import type { ModelRequest } from '@iui/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proseSource, temperatureParts } from '../../../../fixtures/source';
import { createMockFetch } from './mock';
import { readModelConfig } from './config';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInstructions } from './prompt';
import { ModelError, streamModel } from './provider';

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

async function collect(request: ModelRequest, signal = new AbortController().signal) {
  const chunks: string[] = [];
  for await (const chunk of streamModel(request, signal)) chunks.push(chunk);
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
  await enableLive();
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', `Authorization: Bearer ${keyCanary}`);
  const respond = actualMock.createMockFetch('prose', 'legacy', 1);
  const spy = vi.fn(respond);
  mockFetch.mockReturnValue(spy);
  expect((await collect({ ...base, mode: 'mock', scenario: 'prose' })).join('')).toBe(proseSource);
  expect(spy).toHaveBeenCalledTimes(1);
  const [input, init] = spy.mock.calls[0];
  expect(new Request(input, init).headers.get('Authorization')).toBe('Bearer iui-offline-placeholder');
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
      model: 'offline-test-model', input: base.question, instructions: buildInstructions('legacy'),
      stream: true, store: false,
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

it('does not retry HTTP errors and suppresses their body', async () => {
  await enableLive();
  network.mockResolvedValue(new Response(JSON.stringify({ error: { message: `${upstreamCanary} ${keyCanary} ${base.question}` } }), {
    status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
  }));
  await expect(collect(live)).rejects.toMatchObject({ kind: 'upstream', message: '模型请求失败。' });
  expect(network).toHaveBeenCalledTimes(1);
});

const cfg = { ...live, protocol: 'cfg' } as const;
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

it('forces exactly the named Lark tool and yields only its incremental input', async () => {
  await enableLive();
  network.mockResolvedValue(sse(cfgStart, cfgDelta, cfgEnd, cfgItemDone, cfgComplete));
  const usage = vi.fn();
  const stream = streamModel(cfg, new AbortController().signal, undefined, usage);
  expect(await stream.next()).toEqual({ done: false, value: cfgText });
  expect(await stream.next()).toEqual({ done: true, value: undefined });
  expect(usage.mock.calls).toEqual([[{ input_tokens: 12, output_tokens: 34 }]]);
  expect(network).toHaveBeenCalledTimes(1);
  const body = await new Request(...network.mock.calls[0]).json();
  expect(body).toMatchObject({
    input: base.question, instructions: buildInstructions('cfg'), model: 'offline-test-model',
    stream: true, store: false, parallel_tool_calls: false,
    tool_choice: { type: 'custom', name: 'render_ui' },
    tools: [{ type: 'custom', name: 'render_ui', format: { type: 'grammar', syntax: 'lark' } }],
  });
  expect(body.tools).toHaveLength(1);
  expect(body).not.toHaveProperty('text');

  const definition = body.tools[0].format.definition as string;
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
  expect(body).not.toHaveProperty('tools');
  expect(body).toMatchObject({
    input: base.question, instructions: buildInstructions('json'), model: 'offline-test-model',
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
  const stream = streamModel(cfg, new AbortController().signal, undefined, usage);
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
  [cfg, 'tools[0].format'],
  [json, 'text.format'],
] as const)('distinguishes a rejected $0.protocol format without exposing the upstream error', async (request, param) => {
  await enableLive();
  network.mockResolvedValue(new Response(JSON.stringify({ error: { param, message: upstreamCanary } }), {
    status: 400, headers: { 'Content-Type': 'application/json' },
  }));
  const error = await collect(request).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind: 'rejectedFormat', message: '上游拒绝了所选输出协议。' });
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
  const iterator = streamModel({ ...mock, scenario: 'interrupt' }, new AbortController().signal, undefined, usage);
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
