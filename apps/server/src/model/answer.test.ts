import { maxModelSourceBytes, type StreamMessage } from '@iui/protocol';
import { beforeEach, expect, it, vi } from 'vitest';
import { runAnswer } from './answer';
import { readModelConfig } from './config';
import { ModelError, streamModel } from './provider';

vi.mock('./config', () => ({ readModelConfig: vi.fn() }));

vi.mock('./provider', async importOriginal => ({
  ...await importOriginal<typeof import('./provider')>(),
  streamModel: vi.fn(),
}));

const request = { mode: 'mock', scenario: 'prose', answerId: 'local', question: 'private-question' } as const;
const live = { mode: 'live', answerId: 'live', question: request.question } as const;

beforeEach(() => { vi.resetAllMocks(); });

function channel() {
  const connection = new AbortController();
  const log: StreamMessage[] = [];
  const send = async (message: StreamMessage) => { log.push(message); };
  return { connection, log, send, signal: connection.signal, end: vi.fn() };
}

it.each([
  ['# 说明\n```js live\nconst [counter, setCounter] = useState(', 'parse'],
  ['# 说明\n<PrivateIdentifier />\n', 'compile'],
  ['# 说明\n' + '中'.repeat(22000), 'input'],
])('checks the final source and only returns a safe location (%#)', async (source, stage) => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield source; });
  const output = channel();
  await runAnswer(request, output);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage, line: expect.any(Number) },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
  expect(JSON.stringify(output.log)).not.toMatch(/PrivateIdentifier|private-question|answer.complete/);
  expect(output.log.some(event => event.type === 'model.delta')).toBe(false);
  expect(output.end).toHaveBeenCalledOnce();
});

it('does not report an empty response as successful', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield '  '; });
  const output = channel();
  await runAnswer(request, output);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error' });
});

it('publishes the deltas before compiling live source that ends with an unfinished tag', async () => {
  const prefix = '# 有效预览\n';
  const whitespace = ' \t\r\n';
  const unfinished = '<Box';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield prefix;
    yield '';
    yield whitespace;
    yield unfinished;
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.slice(0, 3)).toMatchObject([
    { type: 'answer.start' },
    { type: 'model.delta', delta: prefix },
    { type: 'program.snapshot' },
  ]);
  expect(output.log.filter(event => event.type === 'model.delta').map(event => event.delta)).toEqual([
    prefix, whitespace, unfinished,
  ]);
  expect(output.log.slice(-3)).toMatchObject([
    { type: 'model.delta', delta: unfinished },
    { type: 'diagnostic', stage: 'parse', message: '请检查该行的语法和组件属性。' },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
});

it('keeps the live prefix when the upstream stream fails', async () => {
  const prefix = '# 有效预览\n';
  const partial = '<Box';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield prefix;
    yield partial;
    throw new ModelError('interrupted');
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.map(event => event.type)).toEqual([
    'answer.start', 'model.delta', 'program.snapshot', 'model.delta', 'answer.error',
  ]);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'model.delta', delta: partial },
    { type: 'answer.error', message: '模型流意外断开。' },
  ]);
});

it('relays the exact UTF-8 budget across deltas and rejects the first overflow', async () => {
  const prefix = '# 有效预览\n';
  const beforeEmoji = prefix + '中'.repeat(Math.floor((maxModelSourceBytes - Buffer.byteLength(prefix) - 4) / 3));
  const padding = ' '.repeat(maxModelSourceBytes - Buffer.byteLength(beforeEmoji) - 4);
  const accepted = [beforeEmoji + padding + '\ud83d', '\ude42'];
  const overflow = '多';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield* accepted;
    yield overflow;
    throw new Error('upstream must stop at the limit');
  });
  const output = channel();
  await runAnswer(live, output);
  const relayed = output.log.filter(event => event.type === 'model.delta').map(event => event.delta);
  expect(relayed).toEqual(accepted);
  expect(Buffer.byteLength(relayed.join(''))).toBe(maxModelSourceBytes);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage: 'input', message: '请检查该行的语法和组件属性。' },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
  expect(output.end).toHaveBeenCalledOnce();
});

it('applies the same live configuration to the SDK and the stream deadline', async () => {
  const output = channel();
  const settings = { enabled: true, model: 'test-model', apiKey: 'local-test', timeoutMs: 25 } as const;
  vi.mocked(readModelConfig).mockResolvedValueOnce(settings);
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal, config) {
    expect(config).toBe(settings);
    yield '# 标题';
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  await runAnswer({ mode: 'live', question: '测试', answerId: 'deadline' }, output);
  expect(readModelConfig).toHaveBeenCalledOnce();
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型请求超时。' });
  expect(output.end).toHaveBeenCalledOnce();
});

it.each(['timeout', 'disconnect'])('cancels the upstream on %s', async reason => {
  const output = channel();
  let aborted = false;
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal) {
    yield '# 说明\n';
    const pending = new Promise<void>(resolve => signal.addEventListener('abort', () => {
      aborted = true;
      resolve();
    }, { once: true }));
    if (reason === 'disconnect') output.connection.abort();
    await pending;
    yield '迟到的内容';
  });
  await runAnswer(request, output, 30);
  expect(aborted).toBe(true);
  expect(output.log.map(message => message.type)).toEqual([
    'answer.start', 'program.snapshot', ...(reason === 'timeout' ? ['answer.error'] : []),
  ]);
  expect(output.end).toHaveBeenCalledOnce();
});
