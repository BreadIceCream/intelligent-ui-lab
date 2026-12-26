import type { StreamMessage } from '@iui/protocol';
import { expect, it, vi } from 'vitest';
import { runAnswer } from './answer';
import { readModelConfig } from './config';
import { streamModel } from './provider';

vi.mock('./config', () => ({ readModelConfig: vi.fn() }));

vi.mock('./provider', async importOriginal => ({
  ...await importOriginal<typeof import('./provider')>(),
  streamModel: vi.fn(),
}));

const request = { mode: 'mock', scenario: 'prose', answerId: 'local', question: 'private-question' } as const;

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
  expect(output.end).toHaveBeenCalledOnce();
});

it('does not report an empty response as successful', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield '  '; });
  const output = channel();
  await runAnswer(request, output);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error' });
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
