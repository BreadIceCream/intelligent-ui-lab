import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { KeyReuse } from '@iui/protocol';
import { lstat, mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { defaultBaseURL, defaultModelSettings, isApiKey, isModelId, parseSettingsUpdate, validateSettingsUpdate,
  type ModelSettings, type PublicSettings, type SettingsIssue, type SettingsUpdate } from '@iui/protocol';
import { localProtection, type SecretProtection } from './dpapi';

type StoredSettings = { version: 1; settings: ModelSettings; secret?: string };
type LoadedSettings = StoredSettings & { legacySettings?: ModelSettings };

export type SettingsStoreOptions = {
  directory: string;
  legacyFile: string;
  protect?: SecretProtection;
  projectRoot?: string;
};

const fileName = 'model-settings.json';
const maxSettingsBytes = 64 * 1024;
const posix = process.platform !== 'win32';

export class SettingsInputError extends Error {
  constructor(readonly issue: SettingsIssue) {
    super(issue.message);
  }
}

export class EndpointKeyRequiredError extends SettingsInputError {
  constructor(expired = false) {
    super({ field: 'apiKey', message: expired
      ? '复用密钥的确认已失效，请重新打开设置，再确认当前密钥与目标地址。'
      : '切换 API 根地址需要确认当前密钥，也可以填写新密钥或移除密钥。' });
  }
}

// 同一进程中稳定的版本标识，旧文件无需迁移。服务重启后需重新确认。
const revisionKey = randomBytes(32);
function keyRevision(saved: StoredSettings) {
  return createHmac('sha256', revisionKey)
    .update(JSON.stringify([saved.settings.baseURL ?? defaultBaseURL, saved.secret])).digest('hex');
}

export function mayUseStoredKey(saved: StoredSettings | undefined, target: string, reuse?: KeyReuse) {
  if (!saved?.secret) return false;
  const from = saved.settings.baseURL ?? defaultBaseURL;
  if (!reuse) return from === target;
  return reuse.from === from && reuse.to === target && from !== target && reuse.revision === keyRevision(saved);
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function publicSettings(saved: StoredSettings | undefined, canImport: boolean): PublicSettings {
  return { ...(saved?.settings ?? defaultModelSettings()), hasApiKey: Boolean(saved?.secret), canImport,
    ...(saved?.secret && { keyRevision: keyRevision(saved) }) };
}

function readStoredSettings(raw: string): LoadedSettings {
  const data = JSON.parse(raw) as Partial<StoredSettings> | null;
  if (data?.version !== 1 || (data.secret !== undefined && (typeof data.secret !== 'string' || !data.secret))) {
    throw new Error('模型设置格式无效。');
  }
  const settings = parseSettingsUpdate(data.settings);
  if (settings && settings.apiKey === undefined) return { version: 1, settings, secret: data.secret };

  const previous = data.settings;
  if (!previous || typeof previous !== 'object' || Array.isArray(previous) || Object.hasOwn(previous, 'repairReasoningEffort')) {
    throw new Error('模型设置格式无效。');
  }
  const { repairModel, ...rest } = previous;
  const baseline = parseSettingsUpdate(rest);
  if (!baseline || baseline.apiKey !== undefined || !isModelId(repairModel) || baseline.models.includes(repairModel)) {
    throw new Error('模型设置格式无效。');
  }

  // 只处理旧记录中允许独立存在的修复 ID。列表满时保留已有模型及密钥，等待用户重新选择。
  const legacySettings = baseline.models.length
    ? parseSettingsUpdate({ ...baseline, models: [...baseline.models, repairModel], repairModel }) ?? undefined
    : undefined;
  return {
    version: 1, settings: { ...baseline, repairEnabled: false }, secret: data.secret, legacySettings,
  };
}

function projectSettings(saved: LoadedSettings, key: string | undefined): ModelSettings {
  const { settings, secret, legacySettings } = saved;
  if (!legacySettings || (secret && !isApiKey(key))) return settings;
  if (key !== undefined && settings.models.includes(key)) throw new Error('模型设置格式无效。');
  return key === legacySettings.repairModel ? settings : legacySettings;
}

export function createSettingsStore({ directory, legacyFile, protect = localProtection, projectRoot }: SettingsStoreOptions) {
  const file = join(directory, fileName);
  let pending: Promise<unknown> = Promise.resolve();

  // Import and non-key updates both depend on the current file, so serialize them within the server.
  function update<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.catch(() => undefined);
    return result;
  }

  function assertOutsideProject(location: string) {
    if (!projectRoot) return;
    const path = relative(projectRoot, location);
    if (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)) throw new Error('模型设置目录必须位于项目之外。');
  }

  async function inspectDirectory() {
    const entry = await statIfPresent(directory);
    if (!entry) return false;
    if (!entry.isDirectory() || (posix && (entry.mode & 0o077) !== 0)) throw new Error('模型设置目录必须由当前用户私有。');
    if (projectRoot) assertOutsideProject(await realpath(directory));
    return true;
  }

  async function read() {
    if (!await inspectDirectory()) return;
    const entry = await statIfPresent(file);
    if (!entry) return;
    if (!entry.isFile() || entry.size > maxSettingsBytes || (posix && (entry.mode & 0o077) !== 0)) {
      throw new Error('无法读取模型设置文件。');
    }
    return readStoredSettings(await readFile(file, 'utf8'));
  }

  async function write(data: StoredSettings) {
    const content = JSON.stringify(data);
    if (Buffer.byteLength(content) > maxSettingsBytes) throw new Error('模型设置文件超出限制。');
    assertOutsideProject(directory);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await inspectDirectory();
    const temporary = join(directory, `.${fileName}.${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  function readSecret(saved: StoredSettings | undefined) {
    return saved?.secret ? protect.unseal(saved.secret) : Promise.resolve(undefined);
  }

  async function persist(value: SettingsUpdate, prior?: StoredSettings, reuse?: KeyReuse) {
    const validated = validateSettingsUpdate(value);
    if (!validated.ok) throw new SettingsInputError(validated.issue);
    const { apiKey, ...settings } = validated.value;
    if (reuse && (apiKey !== undefined || !prior?.secret)) throw new EndpointKeyRequiredError(true);
    if (apiKey === undefined && prior?.secret) {
      if (!mayUseStoredKey(prior, settings.baseURL ?? defaultBaseURL, reuse)) {
        throw new EndpointKeyRequiredError(reuse !== undefined);
      }
      const key = await readSecret(prior).catch(() => undefined);
      if (!isApiKey(key)) {
        throw new SettingsInputError({ field: 'apiKey', message: '无法保留当前凭据，请填写新的 API 密钥或移除旧密钥。' });
      }
      const check = validateSettingsUpdate({ ...settings, apiKey: key });
      if (!check.ok) {
        throw new SettingsInputError({ ...check.issue, message: `无法保留当前凭据。${check.issue.message}` });
      }
    }
    const secret = apiKey === undefined ? prior?.secret : apiKey === null ? undefined : await protect.seal(apiKey);
    if (apiKey && !secret) throw new Error('无法保存本机凭据。');
    const saved = { version: 1 as const, settings, secret };
    await write(saved);
    return publicSettings(saved, false);
  }

  async function legacyAvailable() {
    try {
      const entry = await statIfPresent(legacyFile);
      return !!entry?.isFile() && entry.size <= maxSettingsBytes;
    } catch {
      return false;
    }
  }

  return {
    read,
    projectSettings,
    async readSettings() {
      const saved = await read();
      if (saved?.legacySettings) {
        const key = await readSecret(saved).catch(() => undefined);
        return publicSettings({ ...saved, settings: projectSettings(saved, key) }, false);
      }
      return publicSettings(saved, !saved && await legacyAvailable());
    },
    saveSettings: (value: SettingsUpdate, reuse?: KeyReuse) => update(async () => persist(value, await read(), reuse)),
    importSettings: (convert: (source: string) => SettingsUpdate) => update(async () => {
      if (await read() || !await legacyAvailable()) throw new Error('当前无可导入的旧设置。');
      return persist(convert(await readFile(legacyFile, 'utf8')));
    }),
    readSecret,
  };
}
