import type { ModelRequest } from '@iui/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proseSource, temperatureParts } from '../../../../fixtures/source';
import { createMockFetch } from './mock';
import { readModelConfig } from './config';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInstructions } from './prompt';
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
  for await (const chunk of streamModel(request, signal, undefined, undefined, onBoundary)) chunks.push(chunk);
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
    await expect(collect(input as ModelRequest)).rejects.toMatchObject({ kind: 'invalidEffort' });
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
  if (kind === 'rejectedEffort') expect(String(error)).toContain('使用默认强度');
  expect(String(error)).not.toContain(keyCanary);
  expect(String(error)).not.toContain(upstreamCanary);
  expect(network).toHaveBeenCalledOnce();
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
    const iterator = streamModel(live, new AbortController().signal, undefined, undefined, onBoundary);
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
    const iterator = streamModel({ ...live, protocol }, new AbortController().signal, undefined, onUsage);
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

it('projects an unfamiliar output item kind without its underlying type or identity', async () => {
  await enableLive();
  const other = { type: 'function_call', id: 'private other id', name: 'private name', arguments: upstreamCanary };
  const answer = streamedMessage(1, 'final', '正文');
  network.mockResolvedValueOnce(sse(event('response.output_item.added', { output_index: 0, item: other }),
    event('response.output_item.done', { output_index: 0, item: other }), ...answer.frames, completed(other, answer.finished)));
  const boundaries = vi.fn<(boundary: ModelOutputBoundary) => void>();
  expect(await collect(live, undefined, boundaries)).toEqual(['正文']);
  expect(boundaries.mock.calls.flat().slice(0, 2)).toEqual([
    { event: 'added', index: 0, kind: 'other', phase: 'unspecified' }, { event: 'done', index: 0, kind: 'other', phase: 'unspecified' },
  ]);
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
