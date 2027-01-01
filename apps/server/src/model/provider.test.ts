import { componentTypes, type ModelLookup, type ModelRequest } from '@iui/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proseSource, temperatureParts } from '../../../../fixtures/source';
import { createMockFetch } from './mock';
import { readModelConfig } from './config';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInstructions } from './prompt';
import { buildGenerationInstructions, generationFormat, lookupContent } from './discovery';
import { ModelError, streamModel, type ModelOutputBoundary } from './provider';

vi.mock('./mock', async importOriginal => {
  const actual = await importOriginal<typeof import('./mock')>();
  return { createMockFetch: vi.fn(actual.createMockFetch) };
});

const actualMock = await vi.importActual<typeof import('./mock')>('./mock');
vi.mock('./config', () => ({ readModelConfig: vi.fn() }));
const actualConfig = await vi.importActual<typeof import('./config')>('./config');
const config = vi.mocked(readModelConfig);
let tempDir: string;
let store: ReturnType<typeof actualConfig.createModelConfigStore>;
const network = vi.fn<typeof fetch>();
const mockFetch = vi.mocked(createMockFetch);
const base = { answerId: 'offline-test', question: '   保留问题原文和字距？ 📖\n', protocol: 'legacy' } as const;
const live = { ...base, mode: 'live' } as const;
const keyCanary = 'fake-api-key-test-canary';
const upstreamCanary = 'private upstream detail';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'iui-config-'));
  store = actualConfig.createModelConfigStore({
    directory: join(tempDir, 'local'), legacyFile: join(tempDir, '.env'),
    protect: { seal: async key => key, unseal: async stored => stored },
  });
  config.mockReset().mockImplementation(model => store.readModelConfig(model));
  vi.stubEnv('OPENAI_API_KEY', 'unused-env-key');
  vi.stubEnv('OPENAI_MODEL', 'unused-env-model');
  vi.stubEnv('OPENAI_BASE_URL', 'https://unexpected.invalid/v1');
  vi.stubEnv('OPENAI_LOG', 'debug');
  network.mockReset().mockRejectedValue(new Error(upstreamCanary));
  vi.stubGlobal('fetch', network);
  mockFetch.mockReset().mockImplementation((scenario, protocol) => actualMock.createMockFetch(scenario, protocol, 1));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function collect(request: ModelRequest, signal = new AbortController().signal, onBoundary?: (boundary: ModelOutputBoundary) => void) {
  const chunks: string[] = [];
  for await (const chunk of streamModel(request, signal, undefined, { onBoundary })) chunks.push(chunk);
  return chunks;
}

async function enableLive(model = 'offline-test-model', key = keyCanary) {
  await store.saveSettings({ models: [model], apiKey: key, repairEnabled: false });
}

function event(type: string, fields: Record<string, unknown> = {}) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
}

function sse(...frames: string[]) {
  return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream' } });
}

it('uses the official SDK once with independent input and instructions in offline mode', async () => {
  const requests: Request[] = [];
  mockFetch.mockImplementation((scenario, protocol) => {
    const respond = actualMock.createMockFetch(scenario, protocol, 1);
    return (input, init) => {
      requests.push(new Request(input, init));
      return respond(input, init);
    };
  });
  expect(await collect({ ...base, mode: 'mock', scenario: 'temperature' })).toEqual(temperatureParts);
  expect(config).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.method).toBe('POST');
  expect(request.headers.get('Authorization')).toBe('Bearer iui-offline-placeholder');
  expect(await request.json()).toEqual({
    input: base.question, instructions: buildInstructions('legacy'), model: 'iui-offline',
    stream: true, store: false,
  });
  expect(network).not.toHaveBeenCalled();
});

it('does not use configured live credentials, even if mock was selected while live is enabled', async () => {
  await store.saveSettings({ models: ['vendor/model'], baseURL: 'https://provider.example/v1', repairEnabled: false, apiKey: keyCanary });
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', `Authorization: Bearer ${keyCanary}`);
  const respond = actualMock.createMockFetch('prose', 'legacy', 1);
  const spy = vi.fn(respond);
  mockFetch.mockReturnValue(spy);
  expect((await collect({ ...base, mode: 'mock', scenario: 'prose' })).join('')).toBe(proseSource);
  expect(spy).toHaveBeenCalledTimes(1);
  const [input, init] = spy.mock.calls[0];
  const request = new Request(input, init);
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.headers.get('Authorization')).toBe('Bearer iui-offline-placeholder');
  expect(network).not.toHaveBeenCalled();
});

it('splits a raw Responses SSE frame inside a multibyte UTF-8 character', async () => {
  const respond = actualMock.createMockFetch('prose', 'legacy', 1);
  const response = await respond('https://api.openai.com/v1/responses');
  const reader = response.body!.getReader();
  let previous = 0;
  let boundary = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (previous >= 0xc0 && (value[0] & 0xc0) === 0x80) boundary = true;
      previous = value[value.length - 1];
    }
  } finally {
    reader.releaseLock();
  }
  expect(boundary).toBe(true);
  expect(network).not.toHaveBeenCalled();
});

it('preserves the fixed valid prefix when the offline stream ends without a terminal event', async () => {
  const iterator = streamModel({ ...base, mode: 'mock', scenario: 'interrupt' }, new AbortController().signal);
  expect(await iterator.next()).toEqual({ value: temperatureParts[0], done: false });
  expect(await iterator.next()).toEqual({ value: temperatureParts[1], done: false });
  expect(await iterator.next()).toEqual({ value: expect.stringContaining('const fahrenheit'), done: false });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'interrupted' });
  expect(network).not.toHaveBeenCalled();
});

it('passes fixed invalid text to the compiler and rejects a simulated refusal', async () => {
  const input = { ...base, mode: 'mock' } as const;
  expect(await collect({ ...input, scenario: 'invalid' })).toEqual([
    ...temperatureParts.slice(0, 2), '<Unsupported />\n', ...temperatureParts.slice(2),
  ]);
  await expect(collect({ ...input, scenario: 'refusal' })).rejects.toMatchObject({ kind: 'refusal' });
  expect(network).not.toHaveBeenCalled();
});

it('cancels the simulated upstream during the gap before calculation', async () => {
  const abort = new AbortController();
  let upstreamSignal: AbortSignal | null | undefined;
  mockFetch.mockImplementation((scenario, protocol) => {
    const respond = actualMock.createMockFetch(scenario, protocol, 20_000);
    return (input, init) => {
      upstreamSignal = init?.signal;
      return respond(input, init);
    };
  });
  const iterator = streamModel({ ...base, mode: 'mock', scenario: 'temperature' }, abort.signal);
  expect((await iterator.next()).value).toBe(temperatureParts[0]);
  expect((await iterator.next()).value).toBe(temperatureParts[1]);
  const next = iterator.next();
  abort.abort(new Error(upstreamCanary));
  await expect(next).rejects.toMatchObject({ kind: 'cancelled', message: '模型请求已取消。' });
  expect(upstreamSignal?.aborted).toBe(true);
  expect(network).not.toHaveBeenCalled();
});

it('blocks live requests without credentials and rejects stale models before contacting the provider', async () => {
  await expect(collect(live)).rejects.toMatchObject({ kind: 'disabled' });
  await store.saveSettings({ models: ['mock'], repairEnabled: false });
  await expect(collect(live)).rejects.toMatchObject({ kind: 'disabled' });
  await enableLive('configured');
  await expect(collect({ ...live, model: 'stale' })).rejects.toMatchObject({ kind: 'disabled' });
  for (const [model, apiKey] of [['', 'key'], ['model', '']]) {
    config.mockResolvedValueOnce({ enabled: true, model, apiKey });
    await expect(collect(live)).rejects.toMatchObject({ kind: 'configuration', message: '真实模型配置不完整。' });
  }
  expect(network).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
});

it('reads updated local settings on each live request without modifying the shell', async () => {
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  for (const model of ['first', 'second']) {
    await enableLive(model);
    await collect(live);
    const request = new Request(...network.mock.calls.at(-1)!);
    expect(await request.json()).toMatchObject({ model });
  }
  expect(process.env.OPENAI_MODEL).toBe('unused-env-model');
});

it('uses the selected configured model and never transmits the model roster', async () => {
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  await store.saveSettings({ models: ['model-a', 'model-b'], repairEnabled: true, apiKey: keyCanary });
  await collect({ ...live, model: 'model-b' });
  const request = new Request(...network.mock.calls[0]);
  const body = await request.json();
  expect(body.model).toBe('model-b');
  expect(JSON.stringify(body)).not.toContain('model-a');
  expect(request.headers.get('authorization')).toBe('Bearer ' + keyCanary);
});

it('sends only the explicit effort of the selected live model', async () => {
  const model = 'gpt-6-luna';
  await enableLive(model);
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  await collect({ ...live, model, reasoningEffort: 'max' });
  await collect({ ...live, model, reasoningEffort: 'xhigh' });
  await collect({ ...live, model });
  const bodies = await Promise.all(network.mock.calls.map(async call => new Request(...call).json()));
  expect(bodies.map(body => body.model)).toEqual([model, model, model]);
  expect(bodies[0].reasoning).toEqual({ effort: 'max' });
  expect(bodies[1].reasoning).toEqual({ effort: 'xhigh' });
  expect(bodies[2]).not.toHaveProperty('reasoning');
});

it('rejects invalid direct effort settings and prepared model mismatches before transport', async () => {
  const model = 'gpt-6-luna';
  for (const input of [
    { ...live, reasoningEffort: 'max' },
    { ...live, model: 'provider-alias', reasoningEffort: 'maximum' },
    { ...live, model, reasoningEffort: 'minimal' },
    { ...live, model, reasoningEffort: 'none' },
  ] as const) {
    await expect(collect(input as ModelRequest)).rejects.toMatchObject({ kind: 'invalidEffort',
      message: '推理强度无效。请选择低、中、高、超高或最高。' });
  }
  const stream = streamModel({ ...live, model, reasoningEffort: 'max' }, new AbortController().signal,
    { enabled: true, model: 'another-configured-model', apiKey: keyCanary });
  await expect(stream.next()).rejects.toMatchObject({ kind: 'configuration' });
  expect(config).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it('keeps direct mock calls isolated from live-only fields', async () => {
  const requests: Request[] = [];
  mockFetch.mockImplementation((scenario, protocol) => {
    const respond = actualMock.createMockFetch(scenario, protocol, 1);
    return (input, init) => {
      requests.push(new Request(input, init));
      return respond(input, init);
    };
  });
  const mock = { ...base, mode: 'mock', scenario: 'temperature', model: 'gpt-6-luna', reasoningEffort: 'max' } as const;
  await expect(collect(mock as unknown as ModelRequest)).resolves.toEqual(temperatureParts);
  expect(requests).toHaveLength(1);
  const body = await requests[0].json();
  expect(body.model).toBe('iui-offline');
  expect(body).not.toHaveProperty('reasoning');
  expect(network).not.toHaveBeenCalled();
  expect(config).not.toHaveBeenCalled();
});

it('omits a blank output limit and serializes only the current numeric override', async () => {
  vi.stubEnv('OPENAI_MAX_OUTPUT_TOKENS', '777');
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  for (const value of [undefined, '', '"  "', '8192', '1024', '']) {
    const limit = Number(value?.replaceAll('"', '').trim()) || undefined;
    await store.saveSettings({ models: ['offline-test-model'], repairEnabled: false, apiKey: keyCanary,
      timeoutMs: 60000, maxOutputTokens: limit });
    await collect(live);
    const body = await new Request(...network.mock.calls.at(-1)!).json();
    expect(body).toEqual({
      model: 'offline-test-model', input: base.question, instructions: buildGenerationInstructions('legacy', true),
      stream: true, store: false,
      ...generationFormat('legacy', true),
      ...(value === '8192' || value === '1024' ? { max_output_tokens: Number(value) } : {}),
    });
  }
  expect(network).toHaveBeenCalledTimes(6);
});

it.each([
  ['OPENAI_MAX_OUTPUT_TOKENS', '0'], ['OPENAI_MAX_OUTPUT_TOKENS', '-5'],
  ['OPENAI_MAX_OUTPUT_TOKENS', '12.5'], ['OPENAI_MAX_OUTPUT_TOKENS', '1000ms'],
  ['OPENAI_MAX_OUTPUT_TOKENS', '9007199254740992'], ['OPENAI_TIMEOUT_MS', '2147483648'],
  ['OPENAI_TIMEOUT_MS', '0'], ['OPENAI_TIMEOUT_MS', 'private-invalid-value'],
])('rejects invalid %s before sending the request (%#)', async (key, value) => {
  const field = key === 'OPENAI_TIMEOUT_MS' ? 'timeoutMs' : 'maxOutputTokens';
  await expect(store.saveSettings({ models: ['test'], repairEnabled: false,
    [field]: /^-?[0-9.]+$/.test(value) ? Number(value) : value })).rejects.toThrow();
  await expect(collect(live)).rejects.toMatchObject({ kind: 'disabled' });
  expect(network).not.toHaveBeenCalled();
});

it('uses the fixed live endpoint with redirects disabled and ignores repeated full text', async () => {
  await enableLive();
  network.mockResolvedValue(sse(
    event('response.output_text.delta', { delta: '离' }),
    event('response.output_text.delta', { delta: '线' }),
    event('response.output_text.done', { text: '离线' }),
    event('response.completed', { response: { status: 'completed', output: [], output_text: '离线' } }),
  ));
  expect(await collect(live)).toEqual(['离', '线']);
  expect(network).toHaveBeenCalledTimes(1);
  const request = new Request(...network.mock.calls[0]);
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.redirect).toBe('error');
  expect(request.headers.get('Authorization')).toBe(`Bearer ${keyCanary}`);
  expect(await request.json()).toMatchObject({ model: 'offline-test-model', input: base.question });
  expect(mockFetch).not.toHaveBeenCalled();
});

it.each([
  [event('response.failed', { response: { error: { message: upstreamCanary } } }), 'failed'],
  [event('response.incomplete', { response: { incomplete_details: { reason: upstreamCanary } } }), 'incomplete'],
  [event('error', { code: 'server_error', message: upstreamCanary }), 'upstream'],
  [event('response.completed', { response: { status: 'completed', output: [{ type: 'message', content: [
    { type: 'refusal', refusal: upstreamCanary },
  ] }] } }), 'refusal'],
  [event('response.completed', { response: { status: 'failed', output: [] } }), 'upstream'],
  [`data: invalid ${upstreamCanary}\n\n`, 'upstream'],
  ['data: [DONE]\n\n', 'interrupted'],
])('classifies invalid or unsuccessful SDK termination %# without exposing upstream data', async (frame, kind) => {
  await enableLive();
  network.mockResolvedValue(sse(frame));
  const error = await collect(live).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ModelError);
  expect(error).toMatchObject({ kind });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(error).not.toHaveProperty('cause');
  expect(network).toHaveBeenCalledTimes(1);
});

it.each([
  ['reasoning.effort', true, 'rejectedEffort'],
  ['reasoning', true, 'rejectedEffort'],
  ['reasoning[effort]', true, 'rejectedEffort'],
  ['reasoning.effort', false, 'upstream'],
  ['max_output_tokens', true, 'upstream'],
] as const)('classifies an explicit upstream effort rejection only from a matching field (%s, %s)', async (param, selected, kind) => {
  const model = 'gpt-6-luna';
  await enableLive(model);
  network.mockResolvedValueOnce(Response.json({ error: { param, message: `${keyCanary} ${upstreamCanary}` } }, { status: 400 }));
  const request = selected ? { ...live, model, reasoningEffort: 'max' } as const : { ...live, model };
  const error = await collect(request).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind });
  if (kind === 'rejectedEffort') expect(error).toMatchObject({ message: '上游拒绝了所选推理强度。请选择其他档位。' });
  expect(String(error)).not.toContain(keyCanary);
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
});

it('does not retry HTTP errors and suppresses their body', async () => {
  await enableLive();
  network.mockResolvedValue(new Response(JSON.stringify({ error: { message: `${upstreamCanary} ${keyCanary} ${base.question}` } }), {
    status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
  }));
  const error = await collect(live).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'upstream', message: expect.stringContaining('检查服务状态') });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(String(error)).not.toContain(keyCanary);
  expect(network).toHaveBeenCalledTimes(1);
});

it.each([
  [400, null, 'Responses API'],
  [400, 'context_length_exceeded', '缩短问题'],
  [401, null, 'API 密钥'],
  [402, null, '账户余额'],
  [403, null, '调用该模型的权限'],
  [404, null, 'API 根地址和模型 ID'],
  [405, null, '不支持生成请求'],
  [408, null, '超时'],
  [409, null, '检查接口设置'],
  [413, null, '缩短问题'],
  [422, null, '生成参数'],
  [429, null, '生成频率'],
  [429, 'insufficient_quota', '可用额度'],
  [504, null, '超时'],
] as const)('为兼容服务的生成 HTTP %s %s 提供安全提示', async (status, code, expected) => {
  const baseURL = 'https://private-tenant.example/compat/v1';
  const model = 'vendor/private-model';
  await store.saveSettings({ models: [model], baseURL, apiKey: keyCanary, repairEnabled: false });
  network.mockResolvedValueOnce(Response.json({ error: { code, message: `${upstreamCanary} ${keyCanary} ${baseURL} ${model}` } }, {
    status, headers: { 'x-request-id': 'private-request-id' },
  }));
  const error = await collect({ ...live, model }).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'upstream', message: expect.stringContaining(expected) });
  expect(String(error)).toContain(`HTTP ${status}`);
  for (const privateValue of [upstreamCanary, keyCanary, baseURL, model, 'private-request-id']) {
    expect(String(error)).not.toContain(privateValue);
  }
  expect(error).not.toHaveProperty('cause');
  expect(network).toHaveBeenCalledOnce();
});

it.each([
  [new TypeError(`fetch failed at ${upstreamCanary}`), '无法连接模型服务'],
  [new TypeError('fetch failed', { cause: new Error(`Connect Timeout Error ${upstreamCanary}`) }), '连接模型服务超时'],
] as const)('区分 SDK 连接异常且不回显私有网络信息 %#', async (failure, expected) => {
  await enableLive();
  network.mockRejectedValueOnce(failure);
  const error = await collect(live).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ kind: 'upstream', message: expect.stringContaining(expected) });
  expect(error).not.toHaveProperty('cause');
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
});

it.each([
  [event('error', { error: { code: 'rate_limit_exceeded', message: upstreamCanary } }), 'upstream', '生成频率'],
  [`data: ${JSON.stringify({ type: 'error', code: 'context_length_exceeded', message: upstreamCanary })}\n\n`, 'upstream', '缩短问题'],
  [event('response.failed', { response: { error: { code: 'server_error', message: upstreamCanary } } }), 'failed', '检查服务状态'],
  [event('response.incomplete', { response: { incomplete_details: { reason: 'max_output_tokens', detail: upstreamCanary } } }), 'incomplete', '最大输出 Token'],
  [event('response.incomplete', { response: { incomplete_details: { reason: 'content_filter', detail: upstreamCanary } } }), 'incomplete', '内容过滤'],
] as const)('为流内结构化失败提供安全提示且保留终态分类 %#', async (frame, kind, expected) => {
  await enableLive();
  network.mockResolvedValueOnce(sse(frame));
  const error = await collect(live).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind, message: expect.stringContaining(expected) });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
});

const cfg = { ...live, protocol: 'cfg' } as const;

const discoveryTool = 'get_component_docs';

it('离线 C 不使用已保存的服务配置', async () => {
  expect((await collect({ ...base, mode: 'mock', scenario: 'prose', protocol: 'cfg' })).join('')).toContain('学习笔记');
  expect(config).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it.each([
  ['https://api.deepseek.com/v1', 'cfg'],
  ['https://api.deepseek.com/v1', 'legacy'],
  ['https://api.deepseek.com/v1', 'json'],
  ['https://api.deepseek.com.example.org/v1', 'cfg'],
] as const)('对所有来源按提交的协议发起一次请求 %s %s', async (baseURL, protocol) => {
  await store.saveSettings({ models: ['deepseek-chat'], baseURL, apiKey: keyCanary, repairEnabled: false });
  const final = finalDiscoveryAnswer(protocol);
  network.mockResolvedValueOnce(final.response);
  expect(await collect({ ...live, protocol })).toEqual([final.content]);
  expect(new Request(...network.mock.calls[0]).url).toBe(`${baseURL}/responses`);
  expect(network).toHaveBeenCalledOnce();
});

it.each(['tools[1].name', 'tools.1.format', 'tools[1].type'])('区分自定义渲染工具错误 %s', async param => {
  await enableLive();
  network.mockResolvedValueOnce(sse(event('error', { param, message: upstreamCanary })));
  const error = await collect(cfg).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'rejectedFormat', message: expect.stringContaining('输出协议') });
  expect(String(error)).not.toContain(upstreamCanary);
});

it('查阅工具参数错误保留组件查阅提示', async () => {
  await enableLive();
  network.mockResolvedValueOnce(Response.json({ error: { param: 'tools[0].parameters', message: upstreamCanary } }, { status: 400 }));
  const error = await collect(cfg).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'rejectedLookup', message: expect.stringContaining('组件查阅工具') });
  expect(String(error)).not.toContain(upstreamCanary);
});

function lookupFrames(args: string, serial: number, index = 0) {
  const item = { type: 'function_call', name: discoveryTool, id: `function-private-${serial}`,
    call_id: `call-private-${serial}`, arguments: args, status: 'completed' };
  const address = { item_id: item.id, output_index: index };
  const added = event('response.output_item.added', {
    output_index: index, item: { ...item, arguments: '', status: 'in_progress' },
  });
  const middle = Math.floor(args.length / 2);
  const deltas = [args.slice(0, middle), args.slice(middle)].map(delta =>
    event('response.function_call_arguments.delta', { ...address, delta }));
  const parsedArguments = event('response.function_call_arguments.done', { ...address, arguments: args });
  const done = event('response.output_item.done', { output_index: index, item });
  return { item, address, index, added, deltas, parsedArguments, done, frames: [added, ...deltas, parsedArguments, done] };
}

function lookupFinish(output: unknown[], usage?: { input_tokens: number; output_tokens: number }) {
  return event('response.completed', { response: { status: 'completed', output, usage } });
}

function finalDiscoveryAnswer(protocol: ModelRequest['protocol'], usage = { input_tokens: 80, output_tokens: 30 }) {
  if (protocol === 'cfg') {
    const output = [{ type: 'reasoning', id: 'rs_test' }, { ...cfgItem, input: cfgText }];
    return { content: cfgText, response: sse(cfgStart, cfgDelta, cfgEnd, cfgItemDone, lookupFinish(output, usage)) };
  }
  const content = protocol === 'json' ? '{"blocks":[{"md":"完整回答"}]}' : '完整回答';
  const answer = streamedMessage(0, 'last-message', content, 'final_answer');
  return { content, response: sse(...answer.frames, lookupFinish([answer.finished], usage)) };
}

it('收到合法工具开始项就发送信号，参数及回执可以稍后到达', async () => {
  await enableLive();
  const lookup = lookupFrames('{"targets":["Text"]}', 1);
  const encode = new TextEncoder();
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    upstream = controller;
    upstream.enqueue(encode.encode(lookup.added));
  } });
  network.mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
  const final = finalDiscoveryAnswer('legacy');
  network.mockResolvedValueOnce(final.response);

  let observed!: () => void;
  const started = new Promise<void>(resolve => { observed = resolve; });
  let release!: () => void;
  const writing = new Promise<void>(resolve => { release = resolve; });
  const clock = vi.spyOn(performance, 'now').mockReturnValue(50);
  const onLookupStart = vi.fn(async () => {
    clock.mockReturnValue(350);
    observed();
    await writing;
  });
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const onUsage = vi.fn();
  const iterator = streamModel(live, new AbortController().signal, undefined, { onLookupStart, onLookup, onUsage });
  const next = iterator.next();
  try {
    await started;
    expect(onLookupStart.mock.calls).toEqual([[]]);
    expect(onLookup).not.toHaveBeenCalled();
    expect(onUsage).not.toHaveBeenCalled();
    expect(network).toHaveBeenCalledOnce();

    upstream.enqueue(encode.encode([...lookup.frames.slice(1), lookupFinish([lookup.item])].join('')));
    upstream.close();
    await Promise.resolve();
    expect(onLookup).not.toHaveBeenCalled();
    release();
    expect(await next).toEqual({ done: false, value: final.content });
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(onLookup.mock.calls).toEqual([[{ components: ['Text'], elapsedMs: 0 }]]);
    expect(onUsage.mock.calls).toEqual([[{ input_tokens: 80, output_tokens: 30 }]]);
  } finally {
    release();
    clock.mockRestore();
  }
});

it('写入开始信号时取消会停止读取参数，且不发送回执或发起续轮', async () => {
  await enableLive();
  const lookup = lookupFrames('{"targets":["Text"]}', 1);
  network.mockResolvedValueOnce(sse(...lookup.frames, lookupFinish([lookup.item], { input_tokens: 12, output_tokens: 5 })));
  const abort = new AbortController();
  const onLookupStart = vi.fn(async () => { abort.abort(); });
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const onUsage = vi.fn();
  const iterator = streamModel(live, abort.signal, undefined, { onLookupStart, onLookup, onUsage });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'cancelled' });
  expect(onLookupStart.mock.calls).toEqual([[]]);
  expect(onLookup).not.toHaveBeenCalled();
  expect(onUsage).not.toHaveBeenCalled();
  expect(network).toHaveBeenCalledOnce();
});

it.each([
  { namespace: 'outside' }, { arguments: '{"targets":["Text"]}' }, { call_id: '' }, { status: 'completed' },
])('未通过初步身份与调用边界校验时不发送开始信号 %j', async fields => {
  await enableLive();
  const { item } = lookupFrames('{"targets":["Text"]}', 1);
  network.mockResolvedValueOnce(sse(event('response.output_item.added', {
    output_index: 0, item: { ...item, arguments: '', status: 'in_progress', ...fields },
  })));
  const onLookupStart = vi.fn(async () => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onLookupStart });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
  expect(onLookupStart).not.toHaveBeenCalled();
  expect(network).toHaveBeenCalledOnce();
});

it.each(['legacy', 'json', 'cfg'] as const)('%s 查阅可超过两个有进展的轮次，最终正文、用量与续传隔离', async protocol => {
  const model = 'vendor/gpt-6-luna';
  const baseURL = 'https://provider.example/tenant/v1';
  await store.saveSettings({ models: [model], baseURL, repairEnabled: false, apiKey: keyCanary });
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'Authorization: Bearer unused-env\nX-Private: unused-env');
  const first = lookupFrames('{"targets":["Text","Badge"]}', 1, 2);
  const second = lookupFrames('{"targets":["Text","Slider"]}', 2);
  const third = lookupFrames('{"targets":["Table"]}', 3);
  const opaque = 'opaque-reasoning-test-cipher';
  const reasoning = { type: 'reasoning', id: 'reasoning-private-id', encrypted_content: opaque,
    summary: [{ type: 'summary_text', text: upstreamCanary }], content: [{ type: 'reasoning_text', text: upstreamCanary }] };
  const commentary = streamedMessage(1, 'commentary-private-id', '不提交过程正文', 'commentary');
  const paid = { input_tokens: 7, output_tokens: 2 };

  network.mockResolvedValueOnce(sse(
    event('response.output_item.added', { output_index: 0, item: { ...reasoning, encrypted_content: 'unfinished' } }),
    event('response.output_item.done', { output_index: 0, item: reasoning }),
    ...commentary.frames, ...first.frames, lookupFinish([reasoning, commentary.finished, first.item], paid),
  ));
  network.mockResolvedValueOnce(sse(...second.frames, lookupFinish([second.item])));
  network.mockResolvedValueOnce(sse(...third.frames, lookupFinish([third.item], paid)));

  const final = finalDiscoveryAnswer(protocol);
  network.mockResolvedValueOnce(final.response);
  const usage = vi.fn();
  const boundaries = vi.fn();
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const content = [];
  const request = { ...live, protocol, model, reasoningEffort: 'high' as const };
  for await (const delta of streamModel(request, new AbortController().signal, undefined, { onUsage: usage, onBoundary: boundaries, onLookup })) {
    content.push(delta);
  }
  expect(content).toEqual([final.content]);
  expect(network).toHaveBeenCalledTimes(4);
  expect(usage.mock.calls).toEqual([[{ input_tokens: 80, output_tokens: 30 }]]);
  expect(onLookup.mock.calls.flat()).toEqual([
    { components: ['Text', 'Badge'], elapsedMs: expect.any(Number), usage: { inputTokens: 7, outputTokens: 2 } },
    { components: ['Text', 'Slider'], elapsedMs: expect.any(Number) },
    { components: ['Table'], elapsedMs: expect.any(Number), usage: { inputTokens: 7, outputTokens: 2 } },
  ]);
  const trace = JSON.stringify([boundaries.mock.calls, onLookup.mock.calls, usage.mock.calls, content]);
  expect(trace).toContain('function_call');
  for (const privateValue of [opaque, upstreamCanary, 'reasoning-private-id', 'commentary-private-id', 'call-private-1', '不提交过程正文']) {
    expect(trace).not.toContain(privateValue);
  }

  const requests = network.mock.calls.map(args => new Request(...args));
  for (const request of requests) {
    expect(request.url).toBe(`${baseURL}/responses`);
    expect(request.redirect).toBe('error');
    expect(request.headers.get('authorization')).toBe(`Bearer ${keyCanary}`);
    expect(request.headers.get('x-private')).toBeNull();
  }
  const bodies = await Promise.all(requests.map(request => request.json()));
  for (const body of bodies) {
    expect(body).toMatchObject({
      model, store: false, stream: true, reasoning: { effort: 'high' }, instructions: buildGenerationInstructions(protocol, true),
    });
    expect(body).not.toHaveProperty('previous_response_id');
    expect(body).not.toHaveProperty('include');
    expect(body.tools).toContainEqual(expect.objectContaining({ type: 'function', name: discoveryTool, strict: true }));
  }
  expect(bodies[0].input).toBe(base.question);
  const { status: _status, ...firstCall } = first.item;
  expect(bodies[1].input).toEqual([
    { role: 'user', content: base.question },
    { type: 'reasoning', id: reasoning.id, encrypted_content: opaque, summary: [] },
    firstCall,
    { type: 'function_call_output', call_id: first.item.call_id, output: lookupContent(['Text', 'Badge'], protocol) },
  ]);
  expect(bodies[2].input.slice(0, 4)).toEqual(bodies[1].input);
  expect(JSON.parse(bodies[2].input.at(-1).output)).toMatchObject({
    contracts: [{ component: 'Slider' }], alreadyProvided: ['Text'],
  });
  expect(bodies[3].input.slice(0, 6)).toEqual(bodies[2].input);
});

it.each(['repeat', 'entire catalog'] as const)('查阅没有新文档或目录已读完后只有最终生成 (%s)', async scenario => {
  await enableLive();
  const names = scenario === 'repeat' ? ['Text'] : [...componentTypes];
  const first = lookupFrames(JSON.stringify({ targets: names }), 1);
  network.mockResolvedValueOnce(sse(...first.frames, lookupFinish([first.item])));
  if (scenario === 'repeat') {
    const repeat = lookupFrames(first.item.arguments, 2);
    network.mockResolvedValueOnce(sse(...repeat.frames, lookupFinish([repeat.item], { input_tokens: 4, output_tokens: 1 })));
  }
  const final = finalDiscoveryAnswer('cfg');
  network.mockResolvedValueOnce(final.response);
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const emitted = [];
  for await (const delta of streamModel(cfg, new AbortController().signal, undefined, { onLookup })) {
    emitted.push(delta);
  }
  expect(emitted).toEqual([final.content]);
  const repeats = scenario === 'repeat' ? 2 : 1;
  expect(onLookup).toHaveBeenCalledTimes(repeats);
  expect(network).toHaveBeenCalledTimes(repeats + 1);
  const body = await new Request(...network.mock.calls.at(-1)!).json();
  expect(body.instructions).toBe(buildGenerationInstructions('cfg', false));
  expect(body.tools).toEqual([expect.objectContaining({ type: 'custom', name: 'render_ui' })]);
  expect(body.tool_choice).toEqual({ type: 'custom', name: 'render_ui' });
  if (scenario === 'repeat') {
    expect(onLookup.mock.calls.at(-1)?.[0]).toMatchObject({ components: names, usage: { inputTokens: 4, outputTokens: 1 } });
    expect(JSON.parse(body.input.at(-1).output)).toMatchObject({ contracts: [], alreadyProvided: names });
  }
});

it('等待查阅回执期间取消，不续传上下文或计入最终用量', async () => {
  await enableLive();
  const lookup = lookupFrames('{"targets":["Text"]}', 1);
  network.mockResolvedValueOnce(sse(...lookup.frames, lookupFinish([lookup.item], { input_tokens: 3, output_tokens: 2 })));
  const abort = new AbortController();
  let entered!: () => void;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const callback = new Promise<void>(resolve => { finish = resolve; });
  const usage = vi.fn();
  const onLookup = vi.fn(async (_lookup: ModelLookup) => {
    entered();
    await callback;
  });
  const iterator = streamModel(live, abort.signal, undefined, { onUsage: usage, onLookup });
  const next = iterator.next();
  await waiting;
  expect(network).toHaveBeenCalledOnce();
  const rejected = expect(next).rejects.toMatchObject({ kind: 'cancelled' });
  abort.abort();
  finish();
  await rejected;
  expect(network).toHaveBeenCalledOnce();
  expect(usage).not.toHaveBeenCalled();
  expect(onLookup.mock.calls[0][0]).toMatchObject({ components: ['Text'], usage: { inputTokens: 3, outputTokens: 2 } });
});

it.each([
  'wrong delta item', 'wrong delta index', 'mismatched arguments', 'missing arguments done',
  'mismatched call identity', 'multiple actions', 'invalid call shape', 'lookup and pending answer',
] as const)('拒绝查阅协议错误 %s，保留安全终态和已确认回执', async fault => {
  await enableLive();
  const valid = lookupFrames('{"targets":["Text"]}', 1);
  const receipt = { input_tokens: 6, output_tokens: 3 };
  let frames: string[];
  switch (fault) {
    case 'wrong delta item':
      frames = [valid.added, event('response.function_call_arguments.delta', { ...valid.address, item_id: upstreamCanary, delta: 'x' })];
      break;
    case 'wrong delta index':
      frames = [valid.added, event('response.function_call_arguments.delta', { ...valid.address, output_index: 1, delta: 'x' })];
      break;
    case 'mismatched arguments':
      frames = [valid.added, ...valid.deltas, event('response.function_call_arguments.done', { ...valid.address, arguments: upstreamCanary })];
      break;
    case 'missing arguments done':
      frames = [valid.added, ...valid.deltas, valid.done];
      break;
    case 'mismatched call identity':
      frames = [...valid.frames, lookupFinish([{ ...valid.item, call_id: upstreamCanary }], receipt)];
      break;
    case 'multiple actions':
      frames = [...valid.frames, lookupFrames('{"targets":["Slider"]}', 2, 1).added];
      break;
    case 'invalid call shape': {
      const invalid = lookupFrames('{"targets":["Text"],"targets":["Badge"]}', 1);
      frames = [...invalid.frames, lookupFinish([invalid.item], receipt)];
      break;
    }
    case 'lookup and pending answer': {
      const answer = streamedMessage(1, 'pending-final', upstreamCanary);
      frames = [...valid.frames, ...answer.frames, lookupFinish([valid.item, answer.finished], receipt)];
      break;
    }
  }
  network.mockResolvedValueOnce(sse(...frames));
  const usage = vi.fn();
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onUsage: usage, onLookup });
  const error = await iterator.next().catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'protocol' });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
  expect(onLookup).not.toHaveBeenCalled();
  expect(usage.mock.calls).toEqual(fault === 'mismatched call identity' || fault === 'invalid call shape' ? [[receipt]] : []);
});

it('拒绝推理终态改写，只按最后已核验的轮次报告用量', async () => {
  await enableLive();
  const lookup = lookupFrames('{"targets":["Text"]}', 1, 1);
  const reasoning = { type: 'reasoning', id: 'opaque-id', encrypted_content: 'opaque-original', summary: [] };
  const receipt = { input_tokens: 12, output_tokens: 7 };
  network.mockResolvedValueOnce(sse(
    event('response.output_item.added', { output_index: 0, item: reasoning }),
    event('response.output_item.done', { output_index: 0, item: reasoning }),
    ...lookup.frames, lookupFinish([{ ...reasoning, encrypted_content: upstreamCanary }, lookup.item], receipt),
  ));
  const usage = vi.fn();
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onUsage: usage, onLookup });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
  expect(network).toHaveBeenCalledOnce();
  expect(usage.mock.calls).toEqual([[receipt]]);
  expect(onLookup).not.toHaveBeenCalled();
});

it('区别模型拒绝目录工具，保留原协议且不重试', async () => {
  await enableLive();
  network.mockResolvedValueOnce(Response.json({ error: { param: 'tools[0].parameters', message: upstreamCanary } }, { status: 400 }));
  const error = await collect(json).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'rejectedLookup', message: expect.stringContaining('组件查阅工具') });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
});

it.each(['reused tool ID', 'lookup after all docs'] as const)('阻止续轮越界 %s', async fault => {
  await enableLive();
  const names = fault === 'lookup after all docs' ? componentTypes : ['Text'];
  const first = lookupFrames(JSON.stringify({ targets: names }), 1);
  const next = lookupFrames('{"targets":["Table"]}', fault === 'reused tool ID' ? 1 : 2);
  const receipt = { input_tokens: 8, output_tokens: 5 };
  network.mockResolvedValueOnce(sse(...first.frames, lookupFinish([first.item])));
  network.mockResolvedValueOnce(sse(...next.frames, lookupFinish([next.item], receipt)));
  const usage = vi.fn();
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onUsage: usage, onLookup });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
  expect(network).toHaveBeenCalledTimes(2);
  expect(onLookup).toHaveBeenCalledTimes(1);
  expect(usage.mock.calls).toEqual(fault === 'reused tool ID' ? [[receipt]] : []);
});

it('正文已经开始时拒绝混入查阅，并保留先发出的原文', async () => {
  await enableLive();
  const answer = streamedMessage(0, 'body-only', '已到达的正文', 'final_answer');
  const lookup = lookupFrames('{"targets":["Text"]}', 1, 1);
  network.mockResolvedValueOnce(sse(...answer.frames, ...lookup.frames, lookupFinish([answer.finished, lookup.item])));
  const onLookup = vi.fn(async (_lookup: ModelLookup) => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onLookup });
  expect(await iterator.next()).toEqual({ done: false, value: '已到达的正文' });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
  expect(network).toHaveBeenCalledOnce();
  expect(onLookup).not.toHaveBeenCalled();
});
const json = { ...live, protocol: 'json' } as const;
const cfgText = '@@md\n这是正文。@\n\n@@end\n';
const cfgItem = { type: 'custom_tool_call', name: 'render_ui', id: 'ctc_test', call_id: 'call_test', namespace: null };
const cfgIndex = { item_id: cfgItem.id, output_index: 1 };
const cfgStart = event('response.output_item.added', { output_index: 1, item: { ...cfgItem, input: '' } });
const cfgDelta = event('response.custom_tool_call_input.delta', { ...cfgIndex, delta: cfgText });
const cfgEnd = event('response.custom_tool_call_input.done', { ...cfgIndex, input: cfgText });
const cfgItemDone = event('response.output_item.done', { output_index: 1, item: { ...cfgItem, input: cfgText } });
const cfgComplete = event('response.completed', { response: {
  status: 'completed',
  output: [{ type: 'reasoning', id: 'rs_test' }, { ...cfgItem, input: cfgText }],
  usage: { input_tokens: 12, output_tokens: 34, total_tokens: 46 },
} });

function streamedMessage(index: number, id: string, text: string, phase?: 'commentary' | 'final_answer') {
  const item = { type: 'message', id, role: 'assistant', phase };
  const address = { item_id: id, output_index: index, content_index: 0 };
  const part = { type: 'output_text', text };
  const finished = { ...item, status: 'completed', content: [part] };
  const added = event('response.output_item.added', { output_index: index, item: { ...item, status: 'in_progress', content: [] } });
  const delta = event('response.output_text.delta', { ...address, delta: text });
  const frames = [
    added, event('response.content_part.added', { ...address, part: { ...part, text: '' } }), delta,
    event('response.output_text.done', { ...address, text }), event('response.content_part.done', { ...address, part }),
    event('response.output_item.done', { output_index: index, item: finished }),
  ];
  return { added, delta, frames, finished, address };
}

function completed(...output: unknown[]) {
  return event('response.completed', { response: { status: 'completed', output } });
}

it.each(['legacy', 'json', 'cfg'] as const)(
  'keeps only %s answer deltas and reports safe boundaries for explicit commentary', async protocol => {
    await enableLive();
    const reasoning = { type: 'reasoning', id: 'private reason ID', summary: [{ text: 'private reason text' }] };
    const prefix = [
      event('response.output_item.added', { output_index: 0, item: reasoning }),
      event('response.content_part.added', { output_index: 0, item_id: reasoning.id, part: { type: 'reasoning_text', text: upstreamCanary } }),
      event('response.output_item.done', { output_index: 0, item: reasoning }),
    ];
    const commentary = streamedMessage(1, 'private process ID', '<Slider label="不进入回答的过程控件" />', 'commentary');
    const text = protocol === 'json' ? '{"blocks":[{"md":"我先说明正文的形状。"}]}' : '我先说明正文的形状。\r\n';
    const answer = streamedMessage(2, 'private answer ID', text, 'final_answer');
    const doneTool = { ...cfgItem, input: cfgText };
    const toolAddress = { ...cfgIndex, output_index: 2 };
    const frames = protocol === 'cfg' ? [
      event('response.output_item.added', { output_index: 2, item: { ...doneTool, input: '' } }),
      event('response.custom_tool_call_input.delta', { ...toolAddress, delta: cfgText }),
      event('response.custom_tool_call_input.done', { ...toolAddress, input: cfgText }),
      event('response.output_item.done', { output_index: 2, item: doneTool }),
    ] : answer.frames;
    network.mockResolvedValueOnce(sse(...prefix, ...commentary.frames, ...frames,
      completed(reasoning, commentary.finished, protocol === 'cfg' ? doneTool : answer.finished)));

    const boundaries = vi.fn<(boundary: ModelOutputBoundary) => void>();
    expect(await collect({ ...live, protocol }, undefined, boundaries)).toEqual([protocol === 'cfg' ? cfgText : text]);
    const last = protocol === 'cfg' ? { kind: 'custom_tool_call', phase: 'unspecified' } : { kind: 'message', phase: 'final_answer' };
    expect(boundaries.mock.calls.flat()).toEqual([
      { event: 'added', index: 0, kind: 'reasoning', phase: 'unspecified' },
      { event: 'done', index: 0, kind: 'reasoning', phase: 'unspecified' },
      { event: 'added', index: 1, kind: 'message', phase: 'commentary' },
      { event: 'done', index: 1, kind: 'message', phase: 'commentary' },
      { event: 'added', index: 2, ...last }, { event: 'done', index: 2, ...last },
    ]);
    expect(network).toHaveBeenCalledOnce();
  },
);

it.each(['legacy', 'json', 'cfg'] as const)('reports %s mock boundaries independently of usage', async protocol => {
  const onBoundary = vi.fn<(boundary: ModelOutputBoundary) => void>();
  const chunks = await collect({ ...base, mode: 'mock', scenario: 'temperature', protocol }, undefined, onBoundary);
  expect(chunks.join('')).toContain('fahrenheit');
  const kind = protocol === 'cfg' ? 'custom_tool_call' : 'message';
  expect(onBoundary.mock.calls.flat()).toEqual([
    { event: 'added', index: 0, kind, phase: 'unspecified' }, { event: 'done', index: 0, kind, phase: 'unspecified' },
  ]);
  expect(network).not.toHaveBeenCalled();
});

it.each(['legacy', 'json'] as const)('preserves the first %s message without appending a second body', async protocol => {
  await enableLive();
  const first = streamedMessage(0, 'first', '第一份可用内容');
  const second = streamedMessage(1, 'second', upstreamCanary, 'final_answer');
  network.mockResolvedValueOnce(sse(...first.frames, ...second.frames, completed(first.finished, second.finished)));
  const iterator = streamModel({ ...live, protocol }, new AbortController().signal);
  expect(await iterator.next()).toEqual({ done: false, value: '第一份可用内容' });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol', message: '模型输出与所选协议不符。' });
  expect(network).toHaveBeenCalledOnce();
});

it.each(['legacy', 'json'] as const)('rejects %s multiple bodies visible only in the terminal response', async protocol => {
  await enableLive();
  const first = streamedMessage(0, 'first', '第一条').finished;
  const second = streamedMessage(1, 'second', '第二条').finished;
  network.mockResolvedValueOnce(sse(completed(first, second)));
  await expect(collect({ ...live, protocol })).rejects.toMatchObject({ kind: 'protocol' });
});

const processMessage = streamedMessage(0, 'process', upstreamCanary, 'commentary');

it('keeps a known commentary phase when the final records omit it', async () => {
  await enableLive();
  const commentary = { ...processMessage.finished, phase: undefined };
  const answer = streamedMessage(1, 'final', '未标阶段的正文');
  network.mockResolvedValueOnce(sse(...processMessage.frames.slice(0, -1),
    event('response.output_item.done', { output_index: 0, item: commentary }), ...answer.frames, completed(commentary, answer.finished)));
  const boundaries = vi.fn<(boundary: ModelOutputBoundary) => void>();
  expect(await collect(live, undefined, boundaries)).toEqual(['未标阶段的正文']);
  expect(boundaries.mock.calls[1]).toEqual([{ event: 'done', index: 0, kind: 'message', phase: 'commentary' }]);
});

it('rejects a late reclassification of an unphased message to commentary', async () => {
  await enableLive();
  const unphased = streamedMessage(0, 'process', upstreamCanary);
  network.mockResolvedValueOnce(sse(unphased.added, completed(processMessage.finished)));
  await expect(collect(live)).rejects.toMatchObject({ kind: 'protocol' });
});

it.each(['legacy', 'json', 'cfg'] as const)('withholds a real %s message when commentary is first declared on item done', async protocol => {
  await enableLive();
  const undecided = streamedMessage(0, 'process', upstreamCanary);
  const commentary = { ...undecided.finished, phase: 'commentary' };
  const prefix = [...undecided.frames.slice(0, -1), event('response.output_item.done', { output_index: 0, item: commentary })];
  const text = '{"blocks":[{"md":"真实正文。"}]}';
  const answer = streamedMessage(1, 'answer', text, 'final_answer');
  network.mockResolvedValueOnce(protocol === 'cfg'
    ? sse(...prefix, cfgStart, cfgDelta, cfgEnd, cfgItemDone, completed(commentary, { ...cfgItem, input: cfgText }))
    : sse(...prefix, ...answer.frames, completed(commentary, answer.finished)));
  expect(await collect({ ...live, protocol })).toEqual([protocol === 'cfg' ? cfgText : text]);
});

it('waits for a real unphased item to finish while a known final message streams immediately', async () => {
  await enableLive();
  for (const phase of [undefined, 'final_answer'] as const) {
    const answer = streamedMessage(0, 'answer', '正文', phase);
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; } });
    network.mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    const push = (...frames: string[]) => upstream.enqueue(new TextEncoder().encode(frames.join('')));
    const received = vi.fn();
    const onBoundary = vi.fn();
    const iterator = streamModel(live, new AbortController().signal, undefined, { onBoundary });
    const reasoning = { type: 'reasoning', id: 'checkpoint' };
    const checkpoint = phase ? [] : [
      event('response.output_item.added', { output_index: 1, item: reasoning }),
      event('response.output_item.done', { output_index: 1, item: reasoning }),
    ];
    push(answer.added, answer.delta, ...checkpoint);
    const next = iterator.next().then(received);
    if (phase) await next;
    else {
      await vi.waitFor(() => expect(onBoundary).toHaveBeenCalledTimes(3));
      expect(received).not.toHaveBeenCalled();
    }
    push(...answer.frames.slice(3), completed(answer.finished, ...(phase ? [] : [reasoning])));
    upstream.close();
    await next;
    expect(received).toHaveBeenCalledWith({ done: false, value: '正文' });
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
  }
});

const textEndings = ['output_text.done', 'content_part.done', 'output_item.done', 'completed', 'output_text summary'] as const;
it.each(textEndings.flatMap(ending => (['legacy', 'json'] as const).map(protocol => [protocol, ending] as const)))(
  'rejects %s text that differs at %s without replacing incremental output', async (protocol, ending) => {
    await enableLive();
    const first = protocol === 'json' ? '{"blocks":[{"md":"1' : '1';
    const second = protocol === 'json' ? '0"}]}' : '0';
    const answer = streamedMessage(0, 'answer', first + second, 'final_answer');
    const differentText = (first + second).replace('10', '30');
    const changed = { ...answer.finished, content: [{ type: 'output_text', text: differentText }] };
    const usage = { input_tokens: 5, output_tokens: 2 };
    const finishes = {
      'output_text.done': event('response.output_text.done', { ...answer.address, text: differentText }),
      'content_part.done': event('response.content_part.done', { ...answer.address, part: changed.content[0] }),
      'output_item.done': event('response.output_item.done', { output_index: 0, item: changed }),
      completed: event('response.completed', { response: { status: 'completed', output: [changed], usage } }),
      'output_text summary': event('response.completed', {
        response: { status: 'completed', output: [answer.finished], usage, output_text: differentText },
      }),
    };
    const ordered = textEndings.indexOf(ending);
    network.mockResolvedValueOnce(sse(answer.added,
      event('response.output_text.delta', { ...answer.address, delta: first }),
      event('response.output_text.delta', { ...answer.address, delta: second }),
      ...answer.frames.slice(3, 3 + ordered), finishes[ending]));
    const onUsage = vi.fn();
    const iterator = streamModel({ ...live, protocol }, new AbortController().signal, undefined, { onUsage });
    expect(await iterator.next()).toEqual({ done: false, value: first });
    expect(await iterator.next()).toEqual({ done: false, value: second });
    await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
    if (ordered >= 3) expect(onUsage).toHaveBeenCalledWith(usage);
  },
);

it('compares each text part by its content index', async () => {
  await enableLive();
  const answer = streamedMessage(0, 'answer', '10', 'final_answer');
  const endFirst = answer.frames.slice(3, -1);
  const second = { ...answer.address, content_index: 1 };
  const part = { type: 'output_text', text: '20' };
  const finished = { ...answer.finished, content: [...answer.finished.content, part] };
  const frames = [answer.added, answer.delta, ...endFirst,
    event('response.output_text.delta', { ...second, delta: part.text }),
    event('response.output_text.done', { ...second, text: part.text }),
    event('response.output_item.done', { output_index: 0, item: finished })];
  network.mockResolvedValueOnce(sse(...frames, completed(finished)));
  expect(await collect(live)).toEqual(['10', '20']);
  network.mockResolvedValueOnce(sse(...frames, completed({ ...finished, content: [...finished.content].reverse() })));
  await expect(collect(live)).rejects.toMatchObject({ kind: 'protocol' });
});

it('rejects an oversized pending message without yielding its text', async () => {
  await enableLive();
  const answer = streamedMessage(0, 'answer', '字'.repeat(22_000));
  network.mockResolvedValueOnce(sse(...answer.frames, completed(answer.finished)));
  const iterator = streamModel(live, new AbortController().signal);
  await expect(iterator.next()).rejects.toThrow();
});

it('keeps the original CFG tool index when commentary is removed from the completion check', async () => {
  await enableLive();
  const tool = { ...cfgItem, input: cfgText };
  network.mockResolvedValueOnce(sse(...processMessage.frames, cfgStart, cfgDelta, cfgEnd, cfgItemDone,
    completed(tool, processMessage.finished)));
  const iterator = streamModel(cfg, new AbortController().signal);
  expect(await iterator.next()).toEqual({ done: false, value: cfgText });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
});

it.each([['function_call', 'function_call'], ['unregistered_output', 'other']] as const)(
  'rejects unexpected %s and projects its safe boundary without the identity', async (type, kind) => {
  await enableLive();
  const other = { type, id: 'private other id', name: 'private name', arguments: upstreamCanary };
  const answer = streamedMessage(1, 'final', '正文');
  network.mockResolvedValueOnce(sse(event('response.output_item.added', { output_index: 0, item: other }),
    event('response.output_item.done', { output_index: 0, item: other }), ...answer.frames, completed(other, answer.finished)));
  const boundaries = vi.fn<(boundary: ModelOutputBoundary) => void>();
  const onLookupStart = vi.fn(async () => undefined);
  const iterator = streamModel(live, new AbortController().signal, undefined, { onBoundary: boundaries, onLookupStart });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol' });
  expect(boundaries.mock.calls.flat()).toEqual([{ event: 'added', index: 0, kind, phase: 'unspecified' }]);
  expect(onLookupStart).not.toHaveBeenCalled();
});

it.each([
  ['wrong item ID', event('response.output_text.delta', { ...processMessage.address, item_id: 'another', delta: upstreamCanary })],
  ['wrong output index', event('response.output_text.delta', { ...processMessage.address, output_index: 1, delta: upstreamCanary })],
  ['missing output identity', event('response.output_text.delta', { delta: upstreamCanary })],
  ['missing item ID', event('response.output_text.delta', { output_index: 0, delta: upstreamCanary })],
  ['reused identity', streamedMessage(1, 'process', upstreamCanary).added],
  ['conflicting item kind', event('response.output_item.done', { output_index: 0, item: { type: 'reasoning', id: 'process' } })],
  ['message phase on a tool call', event('response.output_item.added', {
    output_index: 1, item: { ...cfgItem, input: '', phase: 'commentary' },
  })],
  ['conflicting phase on done', event('response.output_item.done', {
    output_index: 0, item: { ...processMessage.finished, phase: 'final_answer' },
  })],
  ['conflicting phase on completion', completed({ ...processMessage.finished, phase: 'final_answer' })],
] as const)('fails closed before publishing commentary when the stream provides %s', async (_label, conflict) => {
  await enableLive();
  network.mockResolvedValueOnce(sse(processMessage.added, conflict));
  const iterator = streamModel(live, new AbortController().signal);
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'protocol', message: '模型输出与所选协议不符。' });
  expect(network).toHaveBeenCalledOnce();
});

it.each(['legacy', 'json', 'cfg'] as const)('keeps explicit refusals fatal within %s commentary', async protocol => {
  await enableLive();
  const part = { type: 'refusal', refusal: upstreamCanary };
  for (const frame of [
    event('response.refusal.delta', { ...processMessage.address, delta: upstreamCanary }),
    event('response.content_part.added', { ...processMessage.address, part }),
    event('response.output_item.done', { output_index: 0, item: { ...processMessage.finished, content: [part] } }),
    completed({ ...processMessage.finished, content: [part] }),
  ]) {
    network.mockResolvedValueOnce(sse(processMessage.added, frame));
    await expect(collect({ ...live, protocol })).rejects.toMatchObject({ kind: 'refusal', message: '模型拒绝回答。' });
  }
});

it('permits a direct named Lark tool response and yields only its incremental input', async () => {
  await enableLive();
  network.mockResolvedValue(sse(cfgStart, cfgDelta, cfgEnd, cfgItemDone, cfgComplete));
  const usage = vi.fn();
  const stream = streamModel(cfg, new AbortController().signal, undefined, { onUsage: usage });
  expect(await stream.next()).toEqual({ done: false, value: cfgText });
  expect(await stream.next()).toEqual({ done: true, value: undefined });
  expect(usage.mock.calls).toEqual([[{ input_tokens: 12, output_tokens: 34 }]]);
  expect(network).toHaveBeenCalledTimes(1);
  const body = await new Request(...network.mock.calls[0]).json();
  expect(body).toMatchObject({
    input: base.question, instructions: buildGenerationInstructions('cfg', true), model: 'offline-test-model',
    stream: true, store: false, parallel_tool_calls: false,
    tool_choice: 'required',
    tools: expect.arrayContaining([
      { type: 'custom', name: 'render_ui', description: expect.any(String), format: { type: 'grammar', syntax: 'lark', definition: expect.any(String) } },
      expect.objectContaining({ type: 'function', name: 'get_component_docs', strict: true }),
    ]),
  });
  expect(body.tools).toHaveLength(2);
  expect(body).not.toHaveProperty('text');

  const definition = body.tools.find(({ name }: { name: string }) => name === 'render_ui').format.definition as string;
  const [, terminal] = definition.split('\n');
  const matches = new RegExp(`^(?:${terminal.slice('BLOCK: /'.length, -1)})+$`, 'u');
  for (const text of [cfgText, '@@md\n@\n@@end\n', '@@md\n\n\n@@end\n@@js\nconst value = 10;\n@@end\n']) {
    expect(text).toMatch(matches);
  }
  for (const text of ['', '@@md\n\n@@end\n', '@@md\n@@\n@@end\n', '@@md\na\n@@end', '@@css\na\n@@end\n']) {
    expect(text).not.toMatch(matches);
  }
});

it.each([
  ['the wrong tool name', [event('response.output_item.added', {
    output_index: 1, item: { ...cfgItem, name: upstreamCanary, input: '' },
  })]],
  ['an unexpected namespace', [event('response.output_item.added', {
    output_index: 1, item: { ...cfgItem, namespace: upstreamCanary, input: '' },
  })]],
  ['a delta before its item', [cfgDelta]],
  ['a delta assigned to the wrong item', [cfgStart, event('response.custom_tool_call_input.delta', {
    ...cfgIndex, item_id: upstreamCanary, delta: 'wrong',
  })]],
  ['a delta assigned to the wrong index', [cfgStart, event('response.custom_tool_call_input.delta', {
    ...cfgIndex, output_index: 0, delta: 'wrong',
  })]],
  ['two tool calls', [cfgStart, cfgDelta, cfgEnd, cfgItemDone, cfgStart]],
  ['a late delta', [cfgStart, cfgDelta, cfgEnd, cfgDelta]],
  ['a mismatched final input', [cfgStart, cfgDelta, event('response.custom_tool_call_input.done', {
    ...cfgIndex, input: upstreamCanary,
  })]],
  ['a missing input done event', [cfgStart, cfgDelta, cfgItemDone, cfgComplete]],
  ['a missing output done event', [cfgStart, cfgDelta, cfgEnd, cfgComplete]],
  ['a tool-free completion', [event('response.completed', { response: { status: 'completed', output: [] } })]],
  ['text instead of a tool call', [event('response.output_text.delta', { delta: upstreamCanary })]],
] as const)('rejects CFG with %s using a safe protocol error and no retry', async (_label, frames) => {
  await enableLive();
  network.mockResolvedValue(sse(...frames));
  const error = await collect(cfg).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'protocol', message: '模型输出与所选协议不符。' });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledTimes(1);
});

it('requests a strict schema with only nonempty single-key JSON blocks', async () => {
  await enableLive();
  const text = '{"blocks":[{"md":"正文"}]}';
  network.mockResolvedValue(sse(
    event('response.output_text.delta', { delta: text }),
    event('response.output_text.done', { text }),
    event('response.completed', { response: { status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text }] },
    ] } }),
  ));
  expect(await collect(json)).toEqual([text]);
  expect(network).toHaveBeenCalledTimes(1);
  const body = await new Request(...network.mock.calls[0]).json();
  expect(body.tools).toEqual([expect.objectContaining({ type: 'function', name: 'get_component_docs', strict: true })]);
  expect(body).toMatchObject({
    input: base.question, instructions: buildGenerationInstructions('json', true), model: 'offline-test-model',
    stream: true, store: false,
    text: { format: { type: 'json_schema', strict: true, schema: {
      type: 'object', required: ['blocks'], additionalProperties: false, properties: { blocks: {
        type: 'array', minItems: 1, items: { anyOf: ['md', 'js', 'jsx'].map(kind => ({
          type: 'object', required: [kind], additionalProperties: false,
          properties: { [kind]: { type: 'string', minLength: 1 } },
        })) },
      } },
    } } },
  });
  expect(body.text.format.schema.properties.blocks.items.anyOf).toHaveLength(3);
});

it('retains reported paid usage on incomplete output without exposing private details', async () => {
  await enableLive();
  network.mockResolvedValue(sse(event('response.incomplete', { response: {
    incomplete_details: { reason: upstreamCanary },
    usage: { input_tokens: 12, output_tokens: 34, total_tokens: 46 },
  } })));
  const usage = vi.fn();
  const stream = streamModel(cfg, new AbortController().signal, undefined, { onUsage: usage });
  await expect(stream.next()).rejects.toMatchObject({ kind: 'incomplete', message: '模型未完成回答。' });
  expect(usage.mock.calls).toEqual([[{ input_tokens: 12, output_tokens: 34 }]]);
});

it('rejects tool output in JSON mode', async () => {
  await enableLive();
  network.mockResolvedValue(sse(cfgStart, cfgDelta, cfgEnd, cfgItemDone, cfgComplete));
  await expect(collect(json)).rejects.toMatchObject({ kind: 'protocol' });
  expect(network).toHaveBeenCalledTimes(1);
});

it.each([
  [cfg, 'tools[1].format'],
  [json, 'text.format'],
] as const)('distinguishes a rejected $0.protocol format without exposing the upstream error', async (request, param) => {
  await enableLive();
  network.mockResolvedValue(new Response(JSON.stringify({ error: { param, message: upstreamCanary } }), {
    status: 400, headers: { 'Content-Type': 'application/json' },
  }));
  const error = await collect(request).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'rejectedFormat', message: expect.stringContaining('所选输出协议') });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledTimes(1);
});

it.each(['cfg', 'json'] as const)('keeps all %s offline scenarios and the interactive prefix available', async protocol => {
  const mock = { ...base, mode: 'mock', protocol } as const;
  const temperature = await collect({ ...mock, scenario: 'temperature' });
  expect(temperature[0]).not.toContain('<Slider');
  expect(temperature[1]).toContain('<Slider');
  expect(temperature[2]).toContain('fahrenheit');
  const prefix = temperature.slice(0, 2).join('');
  expect(prefix).toContain('useState(20);');
  expect(prefix).not.toContain('fahrenheit');
  expect((await collect({ ...mock, scenario: 'cart' })).join('')).toContain('subtotal(items) * count');
  expect((await collect({ ...mock, scenario: 'prose' })).join('')).toContain('学习笔记 📖');
  expect((await collect({ ...mock, scenario: 'invalid' })).join('')).toContain('<Unsupported />');
  await expect(collect({ ...mock, scenario: 'refusal' })).rejects.toMatchObject({ kind: 'refusal' });

  const usage = vi.fn();
  const iterator = streamModel({ ...mock, scenario: 'interrupt' }, new AbortController().signal, undefined, { onUsage: usage });
  expect((await iterator.next()).value).toBe(temperature[0]);
  expect((await iterator.next()).value).toBe(temperature[1]);
  expect((await iterator.next()).value).toContain('const fahrenheit = s1 *');
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'interrupted' });
  expect(usage).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it.each(['cfg', 'json'] as const)('cancels %s in the pause after the interactive prefix', async protocol => {
  const abort = new AbortController();
  mockFetch.mockImplementation((scenario, selected) => actualMock.createMockFetch(scenario, selected, 20_000));
  const stream = streamModel({ ...base, mode: 'mock', protocol, scenario: 'temperature' }, abort.signal);
  await stream.next();
  expect((await stream.next()).value).toContain('<Slider');
  const next = stream.next();
  abort.abort(new Error(upstreamCanary));
  await expect(next).rejects.toMatchObject({ kind: 'cancelled', message: '模型请求已取消。' });
  expect(network).not.toHaveBeenCalled();
});
