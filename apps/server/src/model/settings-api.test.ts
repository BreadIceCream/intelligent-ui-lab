import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { defaultBaseURL, defaultModelSettings, parseModelRequest, parseSettingsUpdate } from '@iui/protocol';
import { createReplayMiddleware } from '../middleware';
import { readSettings, readStoredApiKey, saveSettings } from './config';
import { EndpointKeyRequiredError } from './settings-store';

vi.mock('./config', () => ({
  readSettings: vi.fn(), saveSettings: vi.fn(), readStoredApiKey: vi.fn(), importSettings: vi.fn(),
}));
const localFetch = globalThis.fetch;
const remote = vi.fn<typeof fetch>();
const key = 'sk-fake-test-canary';
let server: Server;
let origin: string;
const write = (input: unknown, source: string | null = origin) => localFetch(origin + '/api/settings', {
  method: 'POST', body: JSON.stringify(input),
  headers: { 'content-type': 'application/json', ...(source && { origin: source }) },
});
beforeEach(async () => {
  vi.resetAllMocks();
  const middleware = createReplayMiddleware();
  server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('expected port');
  origin = 'http://127.0.0.1:' + address.port;
  vi.stubGlobal('fetch', remote);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  const stopped = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await stopped;
});

it('只允许本机同源写入和测试，保存后绝不回传密钥', async () => {
  const settings = {
    ...defaultModelSettings(), models: ['demo', 'gpt-6-luna'], baseURL: 'https://provider.example/v1', repairEnabled: true,
    repairModel: 'gpt-6-luna', repairReasoningEffort: 'max' as const,
  };
  const value = { ...settings, apiKey: key };
  for (const source of [null, 'null', 'http://example.invalid']) {
    expect((await write({ action: 'save', value }, source)).status).toBe(403);
    expect((await write({ action: 'test', model: 'demo', apiKey: key }, source)).status).toBe(403);
  }
  expect(saveSettings).not.toHaveBeenCalled();
  const stored = { ...value, hasApiKey: true, canImport: false };
  vi.mocked(saveSettings).mockResolvedValue(stored);
  vi.mocked(readSettings).mockResolvedValue(stored);
  for (const input of [{ action: 'save', value }, { action: 'read' }]) {
    const response = await write(input);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ...settings, hasApiKey: true, canImport: false });
  }
  expect(saveSettings).toHaveBeenCalledWith(value);
  expect(remote).not.toHaveBeenCalled();
});

it.each([
  [{ repairModel: 'private-unlisted-model' }, '已添加的模型'],
  [{ repairModel: 'private-unlisted-model', repairReasoningEffort: 'low' }, '已添加的模型'],
  [{ repairReasoningEffort: 'low' }, '推理强度'],
  [{ repairModel: 'gpt-6-luna', repairReasoningEffort: 'minimal' }, '推理强度'],
  [{ repairModel: 'gpt-6-luna', repairReasoningEffort: 'unknown' }, '推理强度'],
  [{ repairModel: 'gpt-6-luna', repairReasoningEffort: 'default' }, '低、中、高、超高或最高'],
] as const)('拒绝失效的修复模型或强度组合 %j', async (bad, cause) => {
  const response = await write({
    action: 'save', value: { ...defaultModelSettings(), models: ['gpt-6-luna'], apiKey: key, ...bad },
  });
  expect(response.status).toBe(400);
  const message = await response.text();
  expect(message).toContain(cause);
  expect(message).not.toContain(key);
  expect(message).not.toContain('private-unlisted-model');
  expect(saveSettings).not.toHaveBeenCalled();
  expect(remote).not.toHaveBeenCalled();
});
it('查询模型元数据只使用一次 GET，无生成、重定向、重试或自动保存', async () => {
  vi.mocked(readStoredApiKey).mockResolvedValue(key);
  for (const override of [undefined, 'sk-new-fake']) {
    remote.mockResolvedValueOnce(Response.json({ object: 'model', id: 'demo', private: key }));
    const reply = await write({ action: 'test', model: 'demo', apiKey: override });
    expect(await reply.json()).toEqual({ ok: true });
    const request = new Request(...remote.mock.calls.at(-1)!);
    expect(request.url).toBe('https://api.openai.com/v1/models/demo');
    expect(request.method).toBe('GET');
    expect(request.redirect).toBe('error');
    expect(request.body).toBeNull();
    expect(request.headers.get('authorization')).toBe('Bearer ' + (override ?? key));
  }
  expect(readStoredApiKey).toHaveBeenCalledOnce();
  expect(readStoredApiKey).toHaveBeenCalledWith(defaultBaseURL);
  expect(remote).toHaveBeenCalledTimes(2);
  expect(saveSettings).not.toHaveBeenCalled();
});
it('异地试连需要显式密钥，并只发送规范化目的地址和编码后的模型 ID', async () => {
  const baseURL = 'http://127.0.0.1:8416/compatible/v1';
  const model = 'vendor/demo:latest';
  const test = { action: 'test', model, baseURL: `  ${baseURL}/ ` };
  vi.mocked(readStoredApiKey).mockImplementation(async endpoint => endpoint === baseURL ? key : undefined);
  vi.stubEnv('OPENAI_BASE_URL', 'https://unexpected.invalid/v1');
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'Authorization: Bearer unused-env\nX-Private: unused-env');
  for (const address of ['https://other.example/v1', '', 'http://127.0.0.1.example/v1']) {
    expect((await write({ ...test, baseURL: address })).status).toBe(400);
  }
  expect(remote).not.toHaveBeenCalled();
  remote.mockImplementation(async () => Response.json({ object: 'model', id: model }));
  for (const apiKey of [undefined, 'fake-replacement-key']) {
    const response = await write({ ...test, apiKey });
    expect(await response.json()).toEqual({ ok: true });
    const request = new Request(...remote.mock.calls.at(-1)!);
    expect(request.url).toBe(`${baseURL}/models/vendor%2Fdemo:latest`);
    expect(request.method).toBe('GET');
    expect(request.redirect).toBe('error');
    expect(request.headers.get('authorization')).toBe(`Bearer ${apiKey ?? key}`);
    expect(request.headers.get('x-private')).toBeNull();
  }
  expect(readStoredApiKey).toHaveBeenLastCalledWith(baseURL);
  expect(remote).toHaveBeenCalledTimes(2);
  expect(saveSettings).not.toHaveBeenCalled();
});

it('切换地址保存时返回可修正的密钥提示且不触发网络请求', async () => {
  vi.mocked(saveSettings).mockRejectedValueOnce(new EndpointKeyRequiredError());
  const reply = await write({ action: 'save', value: { ...defaultModelSettings(), models: ['vendor/model'],
    baseURL: ' HTTPS://Provider.Example:443/v1/ ', } });
  expect(reply.status).toBe(400);
  expect(await reply.text()).toContain('重新填写或移除 API 密钥');
  expect(saveSettings).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['vendor/model'],
    baseURL: 'https://provider.example/v1', });
  expect(remote).not.toHaveBeenCalled();
});
it.each([401, 403, 404, 429, 500])('拒绝时不返回上游内容或重试 %i', async status => {
  remote.mockImplementation(async () => Response.json({ error: { message: key } }, { status }));
  const reply = await write({ action: 'test', model: 'demo', apiKey: key });
  expect(reply.ok).toBe(false);
  expect(await reply.text()).not.toContain(key);
  expect(remote).toHaveBeenCalledOnce();
});
it('拒绝非法模型、请求覆盖、密钥混入和无效限制', async () => {
  const base = { mode: 'live', question: 'test', protocol: 'cfg', answerId: 'local' };
  expect(parseModelRequest({ ...base, model: 'my-model' })).toEqual({ ...base, model: 'my-model' });
  for (const model of ['../unsafe', 'https://example.com', ' ', key, 'a'.repeat(129)]) {
    expect(parseModelRequest({ ...base, model })).toBeNull();
    expect((await write({ action: 'test', model })).status).toBe(400);
  }
  expect(parseModelRequest({ ...base, model: 'a', mode: 'mock', scenario: 'cart' })).toBeNull();
  for (const bad of [{ models: ['a', 'a'] }, { baseURL: 'example' }, { repairMaxTargets: 4 },
    { timeoutMs: 2147483648 }, { maxOutputTokens: -1 }, { repairMaxRequests: 1.5 }, { apiKey: 'bad\nkey' }]) {
    expect((await write({ action: 'save', value: { ...defaultModelSettings(), ...bad } })).status).toBe(400);
  }
  expect(parseSettingsUpdate({ ...defaultModelSettings(), repairMaxRequests: 10000 })).toBeTruthy();
  expect(remote).not.toHaveBeenCalled();
  expect(saveSettings).not.toHaveBeenCalled();
});
