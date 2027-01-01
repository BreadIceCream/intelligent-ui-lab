import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseStreamMessage, replayModes, type ReplayRequest, type StreamMessage } from '@iui/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { createReplayMiddleware } from './middleware';
import { readModelConfig } from './model/config';
import { renderTestProgram } from './render-test-program';

vi.mock('./model/config', () => ({ readModelConfig: vi.fn(async () => ({ enabled: false })) }));

let server: Server | undefined;

async function listen(options?: Parameters<typeof createReplayMiddleware>[0]) {
  const middleware = createReplayMiddleware(options);
  server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (!server) return;
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
  server = undefined;
});

function post(origin: string, path: string, body: unknown, signal?: AbortSignal) {
  return fetch(`${origin}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
}

async function* stream(response: Response, answerId: string): AsyncGenerator<StreamMessage> {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
  const reader = response.body!.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader();
  let pending = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (pending + value).split('\n\n');
      pending = lines.pop()!;
      for (const line of lines) {
        expect(line.startsWith('data: ')).toBe(true);
        const raw = JSON.parse(line.slice(6));
        const message = parseStreamMessage(raw, answerId);
        expect(message).not.toBeNull();
        if (message?.type === 'program.snapshot' || message?.type === 'repair.baseline') {
          expect(Object.keys(raw.program).sort()).toEqual([
            'answerId', 'bindings', 'collections', 'outputs', 'regions', 'schemaVersion', 'sites', 'source', 'states', 'version',
          ]);
          expect(raw.program.schemaVersion).toBe(2);
        }
        yield message!;
      }
    }
    expect(pending).toBe('');
  } finally {
    reader.releaseLock();
  }
}

async function readPause(messages: AsyncGenerator<StreamMessage>) {
  const messagesBeforePause: StreamMessage[] = [];
  for (;;) {
    const { done, value } = await messages.next();
    if (done) throw new Error('回放在暂停前结束。');
    messagesBeforePause.push(value);
    if (value.type === 'answer.paused') return messagesBeforePause;
  }
}

async function rest(messages: AsyncGenerator<StreamMessage>) {
  const events: StreamMessage[] = [];
  for await (const message of messages) events.push(message);
  return events;
}

function versions(messages: StreamMessage[]) {
  return messages.flatMap(message => message.type === 'program.snapshot' ? [message.program.version] : []);
}

it('serves equivalent program frames for negotiated gzip, identity and byte replay', async () => {
  const origin = await listen();
  const answerId = 'encoding-replay';
  async function replay(encoding: string, mode: ReplayRequest['mode'], compressed: boolean) {
    const response = await fetch(`${origin}/api/replay`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Encoding': encoding },
      body: JSON.stringify({ answerId, mode, scenario: 'input' }),
    });
    expect(response.headers.get('content-encoding')).toBe(compressed ? 'gzip' : null);
    if (mode !== 'byte') expect(response.headers.get('vary')).toContain('Accept-Encoding');
    const messages = stream(response, answerId);
    const staged = await readPause(messages);
    expect(versions(staged)).toEqual([1, 2]);
    expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
    return [...staged, ...await rest(messages)];
  }

  const identity = await replay('gzip;q=0, identity', 'unit', false);
  expect(await replay('gzip', 'unit', true)).toEqual(identity);
  expect(await replay('gzip', 'byte', false)).toEqual(identity);
});

it.each(replayModes)('serves staged snapshots and ignores premature resume (%s)', async mode => {
  const origin = await listen();
  const answerId = `temperature-${mode}`;
  const response = await post(origin, '/api/replay', { answerId, scenario: 'temperature', mode });
  const messages = stream(response, answerId);
  const started = await messages.next();
  expect(started.value).toMatchObject({ type: 'answer.start' });
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(409);

  const paused = await readPause(messages);
  expect(versions(paused)).toEqual([1, 2]);
  const [first, second] = paused.filter(message => message.type === 'program.snapshot');
  expect(first.program).toMatchObject({ states: {}, outputs: [] });
  expect((await renderTestProgram(first.program)).children).toMatchObject([
    { props: { content: '# 温度换算\n\n调整摄氏温度，查看对应的华氏温度。\n\n' } },
  ]);
  expect(second.program).toMatchObject({ states: { s1: 20 }, outputs: [] });
  expect((await renderTestProgram(second.program)).children).toMatchObject([
    { type: 'Markdown' }, { type: 'Slider', props: { label: '摄氏温度' } },
  ]);
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
  const resumed = await rest(messages);
  expect(versions(resumed)).toEqual([2, 1, 3, 4]);
  expect(resumed.slice(0, 2)).toEqual([paused[1], paused[0]]);
  const [, , third, final] = resumed.filter(message => message.type === 'program.snapshot');
  expect(third.program.source).toContain('* 1.8');
  expect((await renderTestProgram(third.program)).children).toMatchObject([
    { type: 'Markdown' }, { type: 'Slider' }, { type: 'Box', children: [] },
  ]);
  expect((await renderTestProgram(final.program)).children).toMatchObject([
    { type: 'Markdown' }, { type: 'Slider' }, { type: 'Box', children: [{ type: 'Value' }] },
  ]);
  expect(resumed.at(-1)).toMatchObject({ type: 'answer.complete' });
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(404);
});

it('writes a UTF-8 character across two HTTP chunks in byte mode', async () => {
  const origin = await listen();
  await new Promise<void>((resolve, reject) => {
    const req = request(`${origin}/api/replay`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
      let previous = 0;
      res.on('data', (chunk: Buffer) => {
        if (previous >= 0xc0 && (chunk[0] & 0xc0) === 0x80) {
          res.destroy();
          resolve();
        }
        previous = chunk[chunk.length - 1];
      });
      res.on('end', () => reject(new Error('回放结束前未观察到跨块 UTF-8 字符。')));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify({ answerId: 'fragment', scenario: 'temperature', mode: 'byte' }));
  });
});

it('sets a compile diagnostic at the second pause and delivers a runtime candidate and repair', async () => {
  const origin = await listen();
  const answerId = 'repair';
  const messages = stream(await post(origin, '/api/replay', { answerId, scenario: 'repair', mode: 'character' }), answerId);
  expect(versions(await readPause(messages))).toEqual([1, 2]);
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
  const broken = await readPause(messages);
  expect(versions(broken)).toEqual([]);
  expect(broken[0]).toMatchObject({ type: 'diagnostic', stage: 'compile', line: 10 });
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
  const repaired = await rest(messages);
  expect(versions(repaired)).toEqual([3, 4]);
  expect(repaired[0]).toMatchObject({ program: { source: expect.stringContaining('/ 0') } });
  expect(repaired[1]).toMatchObject({ program: { source: expect.stringContaining('* 1.8') } });
  expect(repaired.at(-1)).toMatchObject({ type: 'answer.complete' });
});

it.each(['input', 'interrupt'] as const)('handles the fixed %s scenario', async scenario => {
  const origin = await listen();
  const answerId = scenario;
  const messages = stream(await post(origin, '/api/replay', { answerId, scenario, mode: 'random' }), answerId);
  const paused = await readPause(messages);
  expect(versions(paused)).toEqual([1, 2]);
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
  const resumed = await rest(messages);
  if (scenario === 'interrupt') {
    expect(resumed).toEqual([]);
  } else {
    const second = paused[2];
    expect(second.type).toBe('program.snapshot');
    if (second.type !== 'program.snapshot') throw new Error('缺少暂停前快照。');
    const children = (await renderTestProgram(second.program)).children;
    expect(children?.[1]).toMatchObject({ type: 'Input', props: { label: '备注' } });
    const [final] = resumed.filter(message => message.type === 'program.snapshot');
    expect(final.program.version).toBe(3);
    expect((await renderTestProgram(final.program)).children).toMatchObject([
      children?.[0], children?.[1], { type: 'Text', props: { content: '已追加说明' } },
    ]);
    expect(resumed[1]).toMatchObject({ type: 'answer.complete' });
  }
});

it('releases an aborted paused session so the same ID can be replayed', async () => {
  const origin = await listen();
  const options: ReplayRequest = { answerId: 'cancel', scenario: 'interrupt', mode: 'unit' };
  const { answerId } = options;
  const controller = new AbortController();
  const messages = stream(await post(origin, '/api/replay', options, controller.signal), answerId);
  await readPause(messages);
  expect((await post(origin, '/api/replay', options)).status).toBe(409);
  controller.abort();
  await expect(messages.next()).rejects.toThrow();

  let restarted: Response | undefined;
  await expect.poll(async () => {
    restarted = await post(origin, '/api/replay', options);
    return restarted.status;
  }).toBe(200);
  const newMessages = stream(restarted!, answerId);
  expect(versions(await readPause(newMessages))).toEqual([1, 2]);
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(204);
  expect(await rest(newMessages)).toEqual([]);
});

it('terminates and releases a pause that has timed out', async () => {
  const origin = await listen({ pauseTimeoutMs: 40 });
  const answerId = 'timeout';
  const messages = stream(await post(origin, '/api/replay', { answerId, scenario: 'temperature', mode: 'unit' }), answerId);
  await readPause(messages);
  expect(await rest(messages)).toEqual([{ schemaVersion: 1, answerId, type: 'answer.error', message: '等待继续超时。' }]);
  expect((await post(origin, '/api/resume', { answerId })).status).toBe(404);
});

it('rejects wrong methods, foreign origins, bad lengths and bodies with unsupported fields', async () => {
  const origin = await listen();
  const options: ReplayRequest = { answerId: 'bad', scenario: 'temperature', mode: 'unit' };
  const path = `${origin}/api/replay`;
  const badMethod = await fetch(path);
  expect(badMethod.status).toBe(405);
  expect(badMethod.headers.get('allow')).toBe('POST');
  expect((await fetch(path, { method: 'POST', body: 'null' })).status).toBe(415);
  expect((await fetch(path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: 'http://example.invalid',
  }, body: JSON.stringify(options) })).status).toBe(403);
  for (const body of [null, { ...options, mode: 'other' }, { ...options, answerId: '../bad' }, { ...options, source: '' }]) {
    expect((await post(origin, '/api/replay', body)).status).toBe(400);
  }
  expect((await post(origin, '/api/resume', { answerId: 'bad', mode: 'unit' })).status).toBe(400);
  expect((await post(origin, '/api/resume', { answerId: 'missing' })).status).toBe(404);
  expect((await post(origin, '/api/replay', ' '.repeat(1024))).status).toBe(413);
  const invalid = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  expect(invalid.status).toBe(400);

  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.write(' '.repeat(512));
    req.end(' '.repeat(513));
  });
  expect(status).toBe(413);
});

it('routes local SDK output through the compiler and refuses client routing overrides', async () => {
  const origin = await listen();
  const local = globalThis.fetch;
  const outbound: string[] = [];
  vi.stubGlobal('fetch', (url: string, options: RequestInit) => {
    const target = new URL(url);
    if (target.origin === origin) return local(url, options);
    outbound.push(target.origin);
    throw new Error('network blocked');
  });
  vi.stubEnv('OPENAI_API_KEY', 'test-key-must-stay-on-server');
  const mock = { answerId: 'local', mode: 'mock', protocol: 'cfg', question: 'private-question', scenario: 'prose' };
  const send = (data: unknown) => post(origin, '/api/answer', data);
  for (const protocol of [undefined, null, '', 'auto']) {
    expect((await send({ ...mock, protocol })).status).toBe(400);
    expect((await send({ answerId: 'off', mode: 'live', protocol, question: mock.question })).status).toBe(400);
  }
  for (const extra of [{ question: ' ' }, { question: 'x'.repeat(501) }, { baseURL: origin }, { apiKey: 'x' }]) {
    expect((await send({ ...mock, ...extra })).status).toBe(400);
  }
  const events = await rest(stream(await send(mock), mock.answerId));
  expect(events[0].type).toBe('answer.start');
  expect(events.at(-1)?.type).toBe('answer.complete');
  expect(events.at(-1)).not.toHaveProperty('usage');
  expect(versions(events).length).toBeGreaterThan(0);
  expect(events.some(event => event.type === 'model.delta')).toBe(false);
  const live = await rest(stream(await send({ answerId: 'off', mode: 'live', protocol: 'cfg', question: mock.question }), 'off'));
  expect(live.map(event => event.type)).toEqual(['answer.start', 'answer.error']);
  expect(JSON.stringify([events, live])).not.toMatch(/private-question|test-key-must-stay-on-server/);
  expect(outbound).toEqual([]);
});

it.each([
  ['http', 'Custom tool render_ui is not supported', 'HTTP 400 · Custom tool render_ui is not supported'],
  ['failed', 'Tool call failed', 'Tool call failed'],
  ['error', 'Unknown parameter: reasoning.effort', 'Unknown parameter: reasoning.effort'],
  ['http', 'Credential secret-canary rejected', undefined],
  ['http', 'Credential secret%2Dcanary rejected', undefined],
  ['http', 'Authorization: Bearer abc', undefined],
  ['http', 'Invalid request to https://internal.example/path', undefined],
  ['http', 'Echo private-question', undefined],
  ['http', ' ', undefined],
] as const)('本机页面只展示安全的上游错误字段 %#', async (kind, detail, expected) => {
  const origin = await listen({ showProviderErrors: true });
  const answerId = 'provider-error';
  const apiKey = 'secret-canary';
  vi.mocked(readModelConfig).mockResolvedValueOnce({
    enabled: true, model: 'test', apiKey, baseURL: 'https://api.deepseek.com',
  });
  const local = globalThis.fetch;
  const provider = vi.fn(() => {
    const error = { message: detail, debug: apiKey };
    if (kind === 'http') return Response.json({ error }, { status: 400 });
    const frame = kind === 'failed' ? { type: 'response.failed', response: { error } } : { type: 'error', error };
    return new Response('event: ' + frame.type + '\ndata: ' + JSON.stringify(frame) + '\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) =>
    new URL(new Request(url, init).url).origin === origin ? local(url, init) : provider());
  const response = await post(origin, '/api/answer', { answerId, mode: 'live', protocol: 'cfg', question: 'private-question' });
  const messages = await rest(stream(response, answerId));
  const last = messages.at(-1);
  expect(last?.type).toBe('answer.error');
  if (last?.type === 'answer.error') expect(last.providerMessage).toBe(expected);
  expect(JSON.stringify(messages)).not.toContain(apiKey);
  expect(provider).toHaveBeenCalledOnce();
});

it.each([
  ['completed', false], ['completed', true], ['failed', true], ['interrupted', true],
] as const)('relays live text over SSE after upstream %s with recovery set to %s', async (outcome, recover) => {
  const origin = await listen();
  const model = 'configured-model-canary';
  const apiKey = 'configured-key-canary';
  const question = 'input-question-canary';
  const upstream = 'unrelated-upstream-event-canary';
  const rejected = 'PrivateComponentCanary';
  vi.mocked(readModelConfig).mockResolvedValueOnce({ enabled: true, model, apiKey });
  const chunks = [
    '# 原文对照 📖\r\n',
    ' \t\r\n',
    '畅读示例\n\n```js live\nconst [count, setCount] = useState(2);\n```\n',
    '<Slider label="数量" value={count} onChange={setCount} />\n',
    ...(recover ? [`<${rejected} />\n`, '<Text>后续内容</Text>\n'] : []),
  ];
  const upstreamMessages = [
    { type: 'response.created', response: { instructions: upstream } },
    { type: 'response.output_text.delta', delta: '' },
    ...chunks.map(delta => ({ type: 'response.output_text.delta', delta })),
    { type: 'response.reasoning_summary_text.delta', delta: upstream },
    { type: 'response.output_text.done', text: upstream },
    ...(outcome === 'completed'
      ? [{ type: 'response.completed', response: { output: [], status: 'completed', output_text: upstream } }]
      : outcome === 'failed' ? [{ type: 'response.failed', response: { error: { message: upstream } } }] : []),
  ];
  const frames = upstreamMessages.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  const local = globalThis.fetch;
  const respond = vi.fn(async (input: Request) => {
    expect(input.url).toBe('https://api.openai.com/v1/responses');
    expect(input.headers.get('Authorization')).toBe(`Bearer ${apiKey}`);
    expect(await input.json()).toMatchObject({ model, input: question, instructions: expect.any(String) });
    return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const outbound = new Request(input, init);
    return new URL(outbound.url).origin === origin ? local(input, init) : respond(outbound);
  });

  const answerId = 'live-source';
  const response = await post(origin, '/api/answer', { answerId, mode: 'live', protocol: 'legacy', question });
  const messages = await rest(stream(response, answerId));
  expect(messages.filter(event => event.type === 'model.delta').map(event => event.delta)).toEqual(chunks);
  expect(messages.findIndex(event => event.type === 'program.snapshot')).toBeGreaterThan(
    messages.findIndex(event => event.type === 'model.delta'),
  );
  expect(messages.some(event => event.type === 'program.snapshot' && event.program.bindings.length > 0)).toBe(true);
  expect(messages.filter(event => event.type === 'diagnostic')).toMatchObject(recover
    ? [{ stage: 'compile', column: 1, recoverable: true, message: '组件名称未注册。' }] : []);
  if (recover) {
    const program = messages.filter(event => event.type === 'program.snapshot').at(-1)?.program;
    expect((await renderTestProgram(program))?.children?.at(-1))
      .toMatchObject({ type: 'Text', props: { content: '后续内容' } });
    expect(JSON.stringify(messages.filter(event => event.type !== 'model.delta'))).not.toContain(rejected);
  }
  const terminal = { schemaVersion: 1, answerId };
  if (outcome === 'completed') {
    expect(messages.at(-1)).toEqual(recover
      ? { ...terminal, type: 'answer.error', message: '部分组件无法显示。', partial: true }
      : { ...terminal, type: 'answer.complete' });
  } else {
    expect(messages.at(-1)).toEqual({
      ...terminal, type: 'answer.error', message: outcome === 'failed' ? '模型生成失败。' : '模型流意外断开。',
    });
  }
  const wire = JSON.stringify(messages);
  for (const canary of [model, apiKey, question, upstream, 'response.output_text.delta']) {
    expect(wire).not.toContain(canary);
  }
  expect(respond).toHaveBeenCalledOnce();
});

it.each([
  { name: 'complete', outcome: 'completed', upstreamUsage: { input_tokens: 12, output_tokens: 5, total_tokens: 17 },
    usage: { inputTokens: 12, outputTokens: 5 }, terminal: { type: 'answer.complete' } },
  { name: 'zero', outcome: 'completed', upstreamUsage: { input_tokens: 0, output_tokens: 0 },
    usage: { inputTokens: 0, outputTokens: 0 }, terminal: { type: 'answer.complete' } },
  { name: 'unknown', outcome: 'completed', terminal: { type: 'answer.complete' } },
  { name: 'missing a count', outcome: 'completed', upstreamUsage: { input_tokens: 12 }, terminal: { type: 'answer.complete' } },
  { name: 'invalid counts', outcome: 'completed', upstreamUsage: { input_tokens: -1, output_tokens: 5 },
    terminal: { type: 'answer.complete' } },
  { name: 'failed upstream', outcome: 'failed', upstreamUsage: { input_tokens: 12, output_tokens: 0 },
    usage: { inputTokens: 12, outputTokens: 0 }, terminal: { type: 'answer.error', message: '模型生成失败。' } },
  { name: 'incomplete upstream', outcome: 'incomplete', upstreamUsage: { input_tokens: 12, output_tokens: 2 },
    usage: { inputTokens: 12, outputTokens: 2 }, terminal: { type: 'answer.error', message: '模型未完成回答。' } },
  { name: 'partially rendered', outcome: 'completed', upstreamUsage: { input_tokens: 12, output_tokens: 7 },
    source: '标题\n\n<UnknownComponent />\n', usage: { inputTokens: 12, outputTokens: 7 },
    terminal: { type: 'answer.error', message: '部分组件无法显示。', partial: true } },
])('reports $name generation usage on the SSE terminal event and the existing callback', async scenario => {
  const observeUsage = vi.fn();
  const origin = await listen({ onUsage: observeUsage });
  vi.mocked(readModelConfig).mockResolvedValueOnce({ enabled: true, model: 'offline', apiKey: 'fake-only' });
  const upstreamMessages = [
    { type: 'response.created', response: { usage: { input_tokens: 999, output_tokens: 999 } } },
    { type: 'response.output_text.delta', delta: scenario.source ?? '标题\n' },
    { type: `response.${scenario.outcome}`, response: { status: scenario.outcome, output: [], usage: scenario.upstreamUsage } },
  ];
  const upstream = vi.fn((request: Request) => {
    expect(request.url).toBe('https://api.openai.com/v1/responses');
    const frames = upstreamMessages.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const local = globalThis.fetch;
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const outbound = new Request(input, init);
    return new URL(outbound.url).origin === origin ? local(input, init) : upstream(outbound);
  });

  const answerId = 'live-usage';
  const response = await post(origin, '/api/answer', { answerId, mode: 'live', protocol: 'legacy', question: '测试' });
  const messages = await rest(stream(response, answerId));
  const { terminal, usage } = scenario;
  expect(messages.at(-1)).toEqual({ schemaVersion: 1, answerId, ...terminal, ...(usage && { usage }) });
  expect(messages.slice(0, -1).every(message => !('usage' in message))).toBe(true);
  expect(observeUsage.mock.calls).toEqual(usage
    ? [[answerId, { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens }]] : []);
  expect(upstream).toHaveBeenCalledOnce();
});

it('一次真实模式提交可查阅功能组再发布正文，续传数据只在服务端保留', async () => {
  const model = 'fake-local-model';
  const apiKey = 'fake-local-secret';
  const question = '演练按需查阅';
  const answerId = 'inspect-lookup';
  const calls: string[] = [];
  const onUsage = vi.fn();
  const onLookup = vi.fn();
  const onGenerationEnd = vi.fn();
  const resolveModelConfig = vi.fn<typeof readModelConfig>(async () => ({ enabled: true, model, apiKey }));
  const origin = await listen({ resolveModelConfig, onUsage, onLookup, onGenerationEnd });
  const local = globalThis.fetch;
  const source = '<Value value={42} />\n';
  const args = JSON.stringify({ targets: ['Slider', '数值输入', 'Value'] });
  const item = { type: 'function_call', id: 'fc-private', name: 'get_component_docs', call_id: 'call-private' };
  const reasoning = { type: 'reasoning', id: 'rs-private', encrypted_content: 'opaque-private', summary: [] };
  const address = { item_id: item.id, output_index: 1 };
  const call = { ...item, status: 'completed', arguments: args };
  const stub = async (req: Request) => {
    expect(req.url).toBe('https://api.openai.com/v1/responses');
    expect(req.headers.get('authorization')).toBe('Bearer ' + apiKey);
    const body = await req.json();
    expect(body).toMatchObject({ model, store: false, stream: true, parallel_tool_calls: false, reasoning: { effort: 'max' } });
    expect(body).not.toHaveProperty('max_output_tokens');
    expect(body).not.toHaveProperty('previous_response_id');
    if (calls.length === 0) {
      expect(body.input).toBe(question);
    } else {
      expect(onLookup).toHaveBeenCalledOnce();
      expect(onUsage).not.toHaveBeenCalled();
      expect(onGenerationEnd).not.toHaveBeenCalled();
      expect(body.input).toMatchObject([{ role: 'user', content: question }, reasoning, item,
        { type: 'function_call_output', call_id: item.call_id }]);
      const docs = JSON.parse(body.input.at(-1).output);
      expect(docs.contracts.map((entry: { component: string }) => entry.component))
        .toEqual(['Slider', 'RangeSlider', 'Stepper', 'NumberInput', 'Value']);
    }
    calls.push(body.model);
    const events = calls.length === 1 ? [
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: reasoning.id, summary: [] } },
      { type: 'response.output_item.done', output_index: 0, item: reasoning },
      { type: 'response.output_item.added', output_index: 1, item: { ...item, status: 'in_progress', arguments: '' } },
      { type: 'response.function_call_arguments.delta', ...address, delta: args.slice(0, 6) },
      { type: 'response.function_call_arguments.delta', ...address, delta: args.slice(6) },
      { type: 'response.function_call_arguments.done', ...address, name: item.name, arguments: args },
      { type: 'response.output_item.done', output_index: 1, item: call },
      { type: 'response.completed', response: { status: 'completed', output: [reasoning, call],
        usage: { input_tokens: 33, output_tokens: 7 } } },
    ] : [
      { type: 'response.output_text.delta', delta: source },
      { type: 'response.completed', response: { status: 'completed', output: [],
        usage: { input_tokens: 55, output_tokens: 13 } } },
    ];
    return new Response(events.map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''),
      { headers: { 'Content-Type': 'text/event-stream' } });
  };
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    return new URL(req.url).origin === origin ? local(input, init) : stub(req);
  });

  const submission = { answerId, mode: 'live', protocol: 'legacy', model, reasoningEffort: 'max', question };
  for (const key of ['resolveModelConfig', 'onLookup', 'onLookupStart', 'timeoutMs', 'tools']) {
    expect((await post(origin, '/api/answer', { ...submission, [key]: 'forbidden' })).status).toBe(400);
  }
  expect(resolveModelConfig).not.toHaveBeenCalled();
  const events = await rest(stream(await post(origin, '/api/answer', submission), answerId));
  expect(calls).toEqual([model, model]);
  expect(resolveModelConfig.mock.calls).toEqual([[model]]);
  expect(onUsage.mock.calls).toEqual([[answerId, { input_tokens: 55, output_tokens: 13 }]]);
  expect(onGenerationEnd.mock.calls).toEqual([[answerId]]);
  expect(events[1]).toEqual({ schemaVersion: 1, answerId, type: 'model.lookup.start' });
  expect(events.slice(0, 3)).toMatchObject([{ type: 'answer.start' }, { type: 'model.lookup.start' }, {
    type: 'model.lookup', components: ['Slider', 'RangeSlider', 'Stepper', 'NumberInput', 'Value'],
    elapsedMs: expect.any(Number), usage: { inputTokens: 33, outputTokens: 7 },
  }]);
  expect(events.filter(message => message.type === 'model.delta').map(message => message.delta)).toEqual([source]);
  expect(events.some(message => message.type === 'program.snapshot')).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: 'answer.complete', usage: { inputTokens: 55, outputTokens: 13 } });
  const wire = JSON.stringify([events, onLookup.mock.calls, onUsage.mock.calls]);
  for (const privateValue of [model, question, apiKey, 'private', item.name, 'encrypted_content', 'contracts']) {
    expect(wire).not.toContain(privateValue);
  }
});

it('keeps the slider and renders the calculation after an invalid component in mock mode', async () => {
  const origin = await listen();
  const answerId = 'invalid-source';
  const response = await post(origin, '/api/answer', { answerId, mode: 'mock', protocol: 'legacy', scenario: 'invalid', question: '测试' });
  const messages = await rest(stream(response, answerId));
  const programs = messages.filter(event => event.type === 'program.snapshot').map(event => event.program);
  expect(programs.at(-1)).toMatchObject({ bindings: [{ state: 's1' }], outputs: ['fahrenheit'] });
  expect(messages.filter(event => event.type === 'diagnostic')).toMatchObject([
    { stage: 'compile', line: expect.any(Number), column: 1, message: '组件名称未注册。', recoverable: true },
  ]);
  expect(messages.at(-1)).toMatchObject({ type: 'answer.error', message: '部分组件无法显示。', partial: true });
  expect(JSON.stringify(messages)).not.toContain('Unsupported');
  expect(messages.some(event => event.type === 'answer.complete')).toBe(false);
}, 15_000);
