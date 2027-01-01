import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ModelSettings } from '@iui/protocol';
import { createModelConfigStore } from './config';
import { streamModel } from './provider';
import { requestRepair, type RepairInput } from './repair/provider';

const sdkOptions = vi.hoisted(() => vi.fn());
vi.mock('openai', async original => {
  const sdk = await original<typeof import('openai')>();
  return { ...sdk, default: class extends sdk.default {
    constructor(options: ConstructorParameters<typeof sdk.default>[0]) {
      sdkOptions(options);
      super(options);
    }
  } };
});

const key = 'fake-storage-only';
const baseline = { models: ['model-a', 'model-b'], repairEnabled: false };
let temporaryRoot: string;
let temporary: string;
let directory: string;
let legacyFile: string;
let file: string;

function setup() {
  const protect = {
    seal: vi.fn(async (secret: string) => Buffer.from(secret).toString('hex')),
    unseal: vi.fn(async (stored: string) => Buffer.from(stored, 'hex').toString('utf8')),
  };
  return { store: createModelConfigStore({ directory, legacyFile, protect }), protect };
}

async function writeStored(settings: ModelSettings) {
  await mkdir(directory, { mode: 0o700 });
  const raw = JSON.stringify({ version: 1, settings, secret: Buffer.from(key).toString('hex') });
  await writeFile(file, raw, { mode: 0o600 });
  return raw;
}

beforeEach(async () => {
  temporaryRoot = await realpath(tmpdir());
  temporary = await mkdtemp(join(temporaryRoot, 'iui-settings-'));
  directory = join(temporary, 'storage');
  legacyFile = join(temporary, 'legacy.env');
  file = join(directory, 'model-settings.json');
});

afterEach(async () => {
  expect(dirname(temporary)).toBe(temporaryRoot);
  await rm(temporary, { recursive: true, force: true });
});

it('stays offline until the legacy settings are explicitly imported', async () => {
  const { store, protect } = setup();
  expect(await store.readSettings()).toEqual({
    models: [], repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3, hasApiKey: false, canImport: false,
  });
  const legacy = `IUI_ENABLE_LIVE=0\r\nOPENAI_API_KEY=${key}\r\nOPENAI_MODEL="model-a"\r\nOPENAI_TIMEOUT_MS=60000\r\nOPENAI_MAX_OUTPUT_TOKENS=8000\r\nIUI_ENABLE_MODEL_REPAIR=1\r\nIUI_REPAIR_MODEL="  "\r\nIUI_REPAIR_MAX_REQUESTS=4\r\nIUI_REPAIR_MAX_TARGETS=2\r\nIUI_REPAIR_TIMEOUT_MS=900\r\nIUI_REPAIR_MAX_OUTPUT_TOKENS=500\r\n`;
  await writeFile(legacyFile, legacy);
  expect(await store.readSettings()).toMatchObject({ models: [], hasApiKey: false, canImport: true });
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  expect(await store.readStoredApiKey()).toBeUndefined();
  expect(protect.seal).not.toHaveBeenCalled();
  await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });

  const imported = await store.importSettings();
  expect(imported).toMatchObject({ models: ['model-a'], hasApiKey: true, canImport: false });
  expect(JSON.stringify(imported)).not.toContain(key);
  expect(await store.readModelConfig()).toMatchObject({
    enabled: true, apiKey: key, model: 'model-a', maxOutputTokens: 8000, timeoutMs: 60000,
    repair: { model: 'model-a', reasoningEffort: 'high', maxTargets: 2, maxRequests: 4, maxOutputTokens: 500, timeoutMs: 900 },
  });
  await expect(store.importSettings()).rejects.toThrow('当前无可导入的旧设置');
  expect(await readFile(legacyFile, 'utf8')).toBe(legacy);
  expect(await readFile(file, 'utf8')).not.toMatch(/IUI_ENABLE_LIVE|fake-storage-only/u);
});

it('显式导入时迁移有效的根地址，避免将旧密钥用于官方地址', async () => {
  const { store } = setup();
  const baseURL = 'https://legacy-provider.example/compat/v1';
  await writeFile(legacyFile, `OPENAI_API_KEY=${key}\nOPENAI_MODEL=vendor/model\nOPENAI_BASE_URL="${baseURL}/"\n`);
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  expect(await store.importSettings()).toMatchObject({ baseURL, models: ['vendor/model'], hasApiKey: true });
  expect(await store.readStoredApiKey()).toBeUndefined();
  expect(await store.readStoredApiKey(baseURL)).toBe(key);
  expect(await store.readModelConfig()).toMatchObject({ baseURL, model: 'vendor/model' });
});

it('selects only configured models, defaults to the first and uses independent repair limits', async () => {
  const { store, protect } = setup();
  await store.saveSettings({ ...baseline, repairEnabled: true, apiKey: key, maxOutputTokens: 2048, timeoutMs: 7000 });
  expect(await store.readModelConfig('unknown')).toEqual({ enabled: false });
  expect(protect.unseal).not.toHaveBeenCalled();
  expect(await store.readModelConfig()).toMatchObject({ enabled: true, model: 'model-a' });
  expect(await store.readModelConfig('model-b')).toMatchObject({
    enabled: true, model: 'model-b', timeoutMs: 7000, maxOutputTokens: 2048,
    repair: { model: 'model-b', reasoningEffort: 'high', timeoutMs: undefined, maxOutputTokens: undefined, maxRequests: 1, maxTargets: 3 },
  });
  const models = [...baseline.models, 'repair-a'];
  await store.saveSettings({ ...baseline, models, repairEnabled: true, repairModel: 'repair-a', repairMaxRequests: 5, repairMaxTargets: 1 });
  expect(await store.readModelConfig('model-b')).toMatchObject({
    repair: { model: 'repair-a', reasoningEffort: 'high', maxRequests: 5, maxTargets: 1 },
  });
  await store.saveSettings({ ...baseline, models, repairModel: 'repair-a' });
  expect(await store.readModelConfig('model-b')).not.toHaveProperty('repair');
});

it('映射保存的独立修复强度，主模型切换和关停修复不会继承强度', async () => {
  const { store } = setup();
  const updates = {
    ...baseline, models: [...baseline.models, 'gpt-6-luna'], repairEnabled: true,
    repairModel: 'gpt-6-luna', repairReasoningEffort: 'max' as const,
  };
  expect(await store.saveSettings({ ...updates, apiKey: key })).toMatchObject({ repairReasoningEffort: 'max' });
  for (const model of baseline.models) {
    const result = await store.readModelConfig(model);
    expect(result).toMatchObject({ enabled: true, model, repair: { model: 'gpt-6-luna', reasoningEffort: 'max' } });
    expect(result).not.toHaveProperty('reasoningEffort');
  }
  expect(await store.readSettings()).toMatchObject({ repairModel: 'gpt-6-luna', repairReasoningEffort: 'max' });
  await store.saveSettings({ ...updates, repairEnabled: false });
  expect(await store.readModelConfig('model-b')).not.toHaveProperty('repair');
  expect(await store.readSettings()).toMatchObject({ repairModel: 'gpt-6-luna', repairReasoningEffort: 'max' });
});

it('清空并重新打开设置后保留 SDK 可选限制的省略，修复使用高档及一次请求', async () => {
  const { store } = setup();
  const selection = { ...baseline, models: [...baseline.models, 'gpt-6-luna'], repairEnabled: true, repairModel: 'gpt-6-luna' };
  const configured = {
    maxOutputTokens: 3200, timeoutMs: 5000, repairMaxRequests: 4,
    repairTimeoutMs: 900, repairMaxOutputTokens: 600,
  };
  await store.saveSettings({ ...selection, ...configured, repairReasoningEffort: 'max', apiKey: key });
  expect(await store.readSettings()).toMatchObject({ ...configured, repairReasoningEffort: 'max' });
  expect(await store.readModelConfig()).toMatchObject({
    model: 'model-a', maxOutputTokens: 3200, timeoutMs: 5000,
    repair: { model: 'gpt-6-luna', maxRequests: 4, maxOutputTokens: 600, timeoutMs: 900, reasoningEffort: 'max' },
  });

  const saved = await store.saveSettings(selection);
  const { store: reopened } = setup();
  const persisted = await reopened.readSettings();
  expect(persisted).toEqual(saved);
  for (const name of Object.keys(configured)) expect(persisted).not.toHaveProperty(name);
  expect(persisted).toMatchObject({ repairReasoningEffort: 'high' });

  const config = await reopened.readModelConfig();
  expect(config).toMatchObject({
    enabled: true, model: 'model-a', repair: { model: 'gpt-6-luna', reasoningEffort: 'high', maxRequests: 1, maxTargets: 3 },
  });
  expect(config).not.toHaveProperty('reasoningEffort');
  if (!config.enabled || !config.repair) throw new Error('主生成与修复配置应已启用');

  const target: RepairInput = { id: 'expression-20-24', kind: 'expression', source: 'n * +',
    available: ['n'], required: ['n'], problem: '算式缺少操作数' };
  const repairs = [{ id: target.id, replacement: 'n * 2' }];
  const outgoing = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(
      'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    ))
    .mockResolvedValueOnce(Response.json({ status: 'completed', output: [{
      type: 'message', id: 'msg-repair', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: JSON.stringify({ repairs }), annotations: [] }],
    }] }));
  sdkOptions.mockClear();
  vi.stubGlobal('fetch', outgoing);
  try {
    const signal = new AbortController().signal;
    const question = '核对本地计算。';
    const stream = streamModel({ mode: 'live', protocol: 'legacy', answerId: 'cleared-options', question }, signal, config);
    await expect(stream.next()).resolves.toMatchObject({ done: true });
    await expect(requestRepair(config.repair, config.apiKey, question, [target], signal)).resolves.toEqual({ repairs });
    expect(sdkOptions).toHaveBeenCalledTimes(2);
    for (const [options] of sdkOptions.mock.calls) expect(options).not.toHaveProperty('timeout');
    expect(outgoing).toHaveBeenCalledTimes(2);
    const [main, repair] = await Promise.all(outgoing.mock.calls.map(call => new Request(...call).json()));
    expect(main).toMatchObject({ model: 'model-a', stream: true });
    expect(main).not.toHaveProperty('reasoning');
    expect(repair).toMatchObject({ model: 'gpt-6-luna', stream: false, reasoning: { effort: 'high' } });
    for (const body of [main, repair]) expect(body).not.toHaveProperty('max_output_tokens');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('保存拒绝列表外修复 ID 和缺少明确模型的强度，并保留原档案', async () => {
  const { store } = setup();
  await store.saveSettings({ ...baseline, apiKey: key });
  const before = await readFile(file, 'utf8');
  for (const [update, field] of [
    [{ ...baseline, repairModel: 'unknown' }, 'repairModel'],
    [{ ...baseline, repairEnabled: true, repairReasoningEffort: 'low' }, 'repairReasoningEffort'],
    [{ models: ['model-b'], repairEnabled: true, repairModel: 'model-a', repairReasoningEffort: 'low' }, 'repairModel'],
  ] as const) {
    await expect(store.saveSettings({ ...update, models: [...update.models] })).rejects.toMatchObject({ issue: { field } });
  }
  expect(await readFile(file, 'utf8')).toBe(before);
  expect(await store.readModelConfig('unknown')).toEqual({ enabled: false });
  expect(await store.readStoredApiKey()).toBe(key);
});

it('读取旧独立修复模型时补入列表，保留原文件与已配置的默认模型', async () => {
  const { store } = setup();
  const before = await writeStored({ ...baseline, repairEnabled: true, repairModel: 'old-repair' });
  expect(await store.readSettings()).toMatchObject({
    models: ['model-a', 'model-b', 'old-repair'], repairEnabled: true,
    repairModel: 'old-repair', repairReasoningEffort: 'high', hasApiKey: true,
  });
  expect(await store.readModelConfig()).toMatchObject({ enabled: true, model: 'model-a',
    repair: { model: 'old-repair', reasoningEffort: 'high' } });
  expect(await store.readModelConfig('unknown')).toEqual({ enabled: false });
  expect(await store.readModelConfig('old-repair')).toMatchObject({ enabled: true, model: 'old-repair' });
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('旧模型列表已满时仍保留 64 项和原密钥，停用无法呈现的修复模型', async () => {
  const { store } = setup();
  const models = Array.from({ length: 64 }, (_, index) => `model-${index}`);
  const before = await writeStored({ models, repairEnabled: true, repairModel: 'old-repair' });
  const settings = await store.readSettings();
  expect(settings).toMatchObject({ models, repairEnabled: false, hasApiKey: true });
  expect(settings).not.toHaveProperty('repairModel');
  const config = await store.readModelConfig(models[63]);
  expect(config).toMatchObject({ enabled: true, model: models[63], apiKey: key });
  expect(config).not.toHaveProperty('repair');
  expect(await store.readModelConfig('old-repair')).toEqual({ enabled: false });
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('旧独立修复模型可占用第 64 个列表位置', async () => {
  const { store } = setup();
  const models = Array.from({ length: 63 }, (_, index) => `model-${index}`);
  const before = await writeStored({ models, repairEnabled: true, repairModel: 'old-repair' });
  expect(await store.readSettings()).toMatchObject({ models: [...models, 'old-repair'], repairEnabled: true, repairModel: 'old-repair' });
  expect(await store.readModelConfig()).toMatchObject({ enabled: true, model: models[0], repair: { model: 'old-repair' } });
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('旧档的额外修复 ID 恰好等于密钥时不进入公开模型列表', async () => {
  const { store } = setup();
  const before = await writeStored({ ...baseline, repairEnabled: true, repairModel: key });
  const settings = await store.readSettings();
  expect(settings).toMatchObject({ ...baseline, hasApiKey: true });
  expect(JSON.stringify(settings)).not.toContain(key);
  expect(await store.readModelConfig()).not.toHaveProperty('repair');
  expect(await store.readModelConfig(key)).toEqual({ enabled: false });
  expect(await store.readStoredApiKey()).toBe(key);
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('兼容读取仅接受旧独立模型字段，损坏的强度配置不会被改写', async () => {
  const { store } = setup();
  const before = await writeStored({ ...baseline, repairEnabled: true, repairModel: 'old-repair', repairReasoningEffort: 'low' });
  await expect(store.readSettings()).rejects.toThrow('模型设置格式无效');
  await expect(store.saveSettings(baseline)).rejects.toThrow('模型设置格式无效');
  expect(await readFile(file, 'utf8')).toBe(before);
});

it('显式导入旧独立修复模型会保存到列表，密钥不出现在投影中', async () => {
  const { store } = setup();
  const old = `OPENAI_API_KEY=${key}\nOPENAI_MODEL=model-a\nIUI_ENABLE_MODEL_REPAIR=1\nIUI_REPAIR_MODEL=old-repair\n`;
  await writeFile(legacyFile, old);
  expect(await store.readSettings()).toMatchObject({ models: [], canImport: true });
  const imported = await store.importSettings();
  expect(imported).toMatchObject({ models: ['model-a', 'old-repair'], repairModel: 'old-repair', hasApiKey: true });
  expect(JSON.stringify(imported)).not.toContain(key);
  expect(await store.readModelConfig()).toMatchObject({ enabled: true, model: 'model-a', repair: { model: 'old-repair' } });
  expect(await readFile(legacyFile, 'utf8')).toBe(old);
});

it.each(['旧档', '显式导入'] as const)('%s只有修复模型时保留密钥，主生成仍未配置', async kind => {
  const { store } = setup();
  if (kind === '旧档') {
    await writeStored({ models: [], repairEnabled: true, repairModel: 'old-repair' });
  } else {
    await writeFile(legacyFile, `OPENAI_API_KEY=${key}\nIUI_ENABLE_MODEL_REPAIR=1\nIUI_REPAIR_MODEL=old-repair\n`);
    await store.importSettings();
  }
  const settings = await store.readSettings();
  expect(settings).toMatchObject({ models: [], repairEnabled: false, hasApiKey: true });
  expect(settings).not.toHaveProperty('repairModel');
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  expect(await store.readModelConfig('old-repair')).toEqual({ enabled: false });
  expect(await store.readStoredApiKey()).toBe(key);
});

it('retains omitted credentials, supports changing and clearing them, and serializes updates', async () => {
  const { store, protect } = setup();
  const [created, updated] = await Promise.all([
    store.saveSettings({ ...baseline, apiKey: key }),
    store.saveSettings({ ...baseline, models: ['model-updated'] }),
  ]);
  expect(created).toMatchObject({ hasApiKey: true, canImport: false });
  expect(updated).toMatchObject({ models: ['model-updated'], hasApiKey: true });
  expect(protect.seal).toHaveBeenCalledTimes(1);
  expect(await store.readStoredApiKey()).toBe(key);
  await expect(store.saveSettings({ ...baseline, models: [key] })).rejects.toThrow('无法保留当前凭据');
  expect(JSON.stringify(await store.readSettings())).not.toContain(key);
  await store.saveSettings({ ...baseline, apiKey: 'fake-replacement' });
  expect(await store.readStoredApiKey()).toBe('fake-replacement');
  expect(await store.saveSettings({ ...baseline, apiKey: null })).toMatchObject({ hasApiKey: false });
  expect(await store.readStoredApiKey()).toBeUndefined();
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  expect(await readdir(directory)).toEqual(['model-settings.json']);
});

it('keeps the prior settings if protection or validation fails', async () => {
  const { store, protect } = setup();
  await store.saveSettings({ ...baseline, apiKey: key });
  const before = await readFile(file, 'utf8');
  protect.seal.mockRejectedValueOnce(new Error('unavailable'));
  await expect(store.saveSettings({ ...baseline, models: ['other'], apiKey: 'fake-new' })).rejects.toThrow();
  await expect(store.saveSettings({ ...baseline, repairTimeoutMs: 2147483648 })).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe(before);
  expect(await store.readModelConfig()).toMatchObject({ enabled: true, model: 'model-a' });
});

it('确认仅对原地址、目标地址和原密钥有效，试连不写盘，保存后授权自动失效', async () => {
  const { store, protect } = setup();
  const from = 'https://provider.example/a';
  const to = 'https://provider.example/b';
  const value = { models: ['vendor/chat'], repairEnabled: false };
  const original = await store.saveSettings({ ...value, baseURL: from, apiKey: key });
  const grant = { from, to, revision: original.keyRevision! };
  const raw = await readFile(file, 'utf8');
  protect.unseal.mockClear();
  for (const bad of [{ ...grant, to: from }, { ...grant, from: to }, { ...grant, revision: 'expired' }]) {
    expect(await store.readStoredApiKey(to, bad)).toBeUndefined();
    await expect(store.saveSettings({ ...value, baseURL: to }, bad)).rejects.toMatchObject({
      issue: { field: 'apiKey', message: expect.stringContaining('确认已失效') },
    });
  }
  expect(protect.unseal).not.toHaveBeenCalled();
  expect(await store.readStoredApiKey(to, grant)).toBe(key);
  expect(await readFile(file, 'utf8')).toBe(raw);
  const changed = await store.saveSettings({ ...value, baseURL: from, apiKey: 'replacement-test-key' });
  expect(await store.readStoredApiKey(to, grant)).toBeUndefined();
  await expect(store.saveSettings({ ...value, baseURL: to }, grant)).rejects.toMatchObject({
    issue: { field: 'apiKey', message: expect.stringContaining('确认已失效') },
  });
  const latest = { ...grant, revision: changed.keyRevision! };
  const saved = await store.saveSettings({ ...value, baseURL: to }, latest);
  expect(saved.baseURL).toBe(to);
  expect(await store.readStoredApiKey(to)).toBe('replacement-test-key');
  expect(await store.readStoredApiKey(from)).toBeUndefined();
  expect(await store.readStoredApiKey(to, latest)).toBeUndefined();
  expect(await readFile(file, 'utf8')).not.toContain(latest.revision);
});

it('没有复用确认时，只允许带新密钥或清除密钥后切换', async () => {
  const { store, protect } = setup();
  const baseURL = 'https://provider.example/tenant/v1';
  const newBaseURL = 'https://provider.example/other-tenant/v1';
  const models = ['vendor/generate', 'vendor/repair'];
  const settings = { models, repairEnabled: true, repairModel: models[1] };
  await store.saveSettings({ ...settings, baseURL: '  HTTPS://Provider.Example:443/tenant/v1/ ', apiKey: key });
  const saved = await store.saveSettings({ ...settings, baseURL });
  expect(saved).toMatchObject({ baseURL, hasApiKey: true });
  expect(JSON.stringify(saved)).not.toContain(key);
  expect(await setup().store.readSettings()).toEqual(saved);
  expect(await store.readModelConfig()).toMatchObject({
    enabled: true, apiKey: key, model: models[0], baseURL, repair: { model: models[1], baseURL },
  });

  protect.unseal.mockClear();
  const raw = await readFile(file, 'utf8');
  for (const candidate of [newBaseURL, '', 'https://api.openai.com/v1']) {
    expect(await store.readStoredApiKey(candidate || undefined)).toBeUndefined();
    await expect(store.saveSettings({ ...settings, baseURL: candidate })).rejects.toThrow('切换 API 根地址');
  }
  await expect(store.saveSettings({ ...settings, baseURL: 'https://user:secret@provider.example' })).rejects.toThrow();
  expect(protect.unseal).not.toHaveBeenCalled();
  expect(await readFile(file, 'utf8')).toBe(raw);
  expect(await store.readStoredApiKey(baseURL)).toBe(key);

  const replacement = 'fake-new-endpoint-key';
  expect(await store.saveSettings({ ...settings, baseURL: newBaseURL, apiKey: replacement }))
    .toMatchObject({ baseURL: newBaseURL, hasApiKey: true });
  expect(await store.readStoredApiKey(baseURL)).toBeUndefined();
  expect(await store.readStoredApiKey(newBaseURL)).toBe(replacement);
  const cleared = await store.saveSettings({ ...settings, apiKey: null });
  expect(cleared.hasApiKey).toBe(false);
  expect(cleared).not.toHaveProperty('baseURL');
  expect(await store.readModelConfig()).toEqual({ enabled: false });
});

it('把明确填写的官方地址与留空视为同一密钥目的地', async () => {
  const { store } = setup();
  await store.saveSettings({ ...baseline, apiKey: key });
  await store.saveSettings({ ...baseline, baseURL: 'https://api.openai.com/v1/' });
  expect(await store.readStoredApiKey()).toBe(key);
  expect(await store.saveSettings(baseline)).not.toHaveProperty('baseURL');
  expect(await store.readStoredApiKey()).toBe(key);
});

it('refuses to replace damaged storage or accept an invalid migration', async () => {
  const { store } = setup();
  await writeFile(legacyFile, `OPENAI_MODEL=model-a\nOPENAI_API_KEY=${key}\nIUI_REPAIR_MAX_REQUESTS=2.5`);
  await expect(store.importSettings()).rejects.toMatchObject({ issue: { field: 'repairMaxRequests' } });
  await writeFile(legacyFile, `OPENAI_MODEL=model-a\nOPENAI_API_KEY=${key}\nOPENAI_BASE_URL=http://legacy-provider.example/v1`);
  await expect(store.importSettings()).rejects.toMatchObject({ issue: { field: 'baseURL' } });
  await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await store.readSettings()).toMatchObject({ canImport: true, hasApiKey: false });
  await mkdir(directory, { mode: 0o700 });
  await writeFile(file, '{', { mode: 0o600 });
  await expect(store.saveSettings({ ...baseline, apiKey: key })).rejects.toThrow();
  await expect(store.importSettings()).rejects.toThrow();
  await expect(store.readSettings()).rejects.toThrow();
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  expect(await readFile(file, 'utf8')).toBe('{');
});

it('refuses to store credentials inside the workspace', async () => {
  const projectRoot = join(temporary, 'checkout');
  await mkdir(projectRoot);
  const unsafeDirectory = join(projectRoot, 'storage');
  const store = createModelConfigStore({ directory: unsafeDirectory, projectRoot, legacyFile });
  await expect(store.saveSettings(baseline)).rejects.toThrow('模型设置目录必须位于项目之外');
  await expect(access(unsafeDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
});

it.skipIf(process.platform === 'win32')('refuses to store credentials in an alias resolving into the workspace', async () => {
  const projectRoot = join(temporary, 'checkout');
  const alias = join(temporary, 'outside');
  await mkdir(projectRoot);
  await symlink(projectRoot, alias, 'dir');
  const unsafeDirectory = join(alias, 'storage');
  const store = createModelConfigStore({ directory: unsafeDirectory, projectRoot, legacyFile });
  await expect(store.saveSettings(baseline)).rejects.toThrow('模型设置目录必须位于项目之外');
  await expect(access(join(projectRoot, 'storage', 'model-settings.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.skipIf(process.platform !== 'win32')('persists the fake credential using Windows user protection', async () => {
  const options = { directory, legacyFile };
  const store = createModelConfigStore(options);
  expect(await store.saveSettings({ ...baseline, apiKey: key })).toMatchObject({ hasApiKey: true });
  const stored = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  expect(stored.secret).toMatch(/^[A-Za-z0-9+/]+={0,2}$/u);
  expect(JSON.stringify(stored)).not.toContain(key);
  expect(await createModelConfigStore(options).readStoredApiKey()).toBe(key);
}, 20_000);

it.skipIf(process.platform === 'win32')('restricts the file to the local user and refuses existing unsafe permissions', async () => {
  const store = createModelConfigStore({ directory, legacyFile });
  await store.saveSettings({ ...baseline, apiKey: key });
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  await chmod(file, 0o644);
  const before = await readFile(file, 'utf8');
  expect(await store.readModelConfig()).toEqual({ enabled: false });
  await expect(store.saveSettings({ ...baseline, apiKey: 'fake-other' })).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe(before);
});
