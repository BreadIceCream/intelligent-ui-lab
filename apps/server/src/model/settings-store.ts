import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { defaultBaseURL, defaultModelSettings, includesApiKey, isApiKey, isModelId, parseSettingsUpdate, type ModelSettings, type PublicSettings, type SettingsUpdate } from '@iui/protocol';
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

export class EndpointKeyRequiredError extends Error {
  constructor() {
    super('切换 API 根地址后，请重新填写或移除 API 密钥。');
  }
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function publicSettings(saved: StoredSettings | undefined, canImport: boolean): PublicSettings {
  return { ...(saved?.settings ?? defaultModelSettings()), hasApiKey: Boolean(saved?.secret), canImport };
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

  async function persist(value: SettingsUpdate, prior?: StoredSettings) {
    const validated = parseSettingsUpdate(value);
    if (!validated) throw new Error('模型设置格式无效。');
    const { apiKey, ...settings } = validated;
    if (apiKey === undefined && prior?.secret) {
      if ((settings.baseURL ?? defaultBaseURL) !== (prior.settings.baseURL ?? defaultBaseURL)) {
        throw new EndpointKeyRequiredError();
      }
      const key = await readSecret(prior);
      if (!isApiKey(key) || includesApiKey(key, settings.models, settings.baseURL)) {
        throw new Error('无法保留当前凭据，请检查模型名称或提供新的 API 密钥。');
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
    saveSettings: (value: SettingsUpdate) => update(async () => persist(value, await read())),
    importSettings: (convert: (source: string) => SettingsUpdate) => update(async () => {
      if (await read() || !await legacyAvailable()) throw new Error('当前无可导入的旧设置。');
      return persist(convert(await readFile(legacyFile, 'utf8')));
    }),
    readSecret,
  };
}
