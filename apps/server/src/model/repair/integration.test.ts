import { beforeEach, expect, it, vi } from 'vitest';
import { applyRepairRecords, parseStreamMessage, type StreamMessage } from '@iui/protocol';
import { RuntimeController } from '../../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../../packages/runtime/src/quickjs';
import { runAnswer } from '../answer';
import { readModelConfig } from '../config';
import { streamModel } from '../provider';
import { requestRepair, RepairProviderError } from './provider';

vi.mock('../config', async orig => ({ ...await orig<typeof import('../config')>(), readModelConfig: vi.fn() }));
vi.mock('../provider', async orig => ({ ...await orig<typeof import('../provider')>(), streamModel: vi.fn() }));
vi.mock('./provider', async orig => ({ ...await orig<typeof import('./provider')>(), requestRepair: vi.fn() }));

const live = { mode: 'live', answerId: 'parallel', protocol: 'cfg', question: '摄氏换算为华氏' } as const;
const settings = { enabled: true, model: 'offline', apiKey: 'fake-only',
  repair: { model: 'offline', maxTargets: 3, timeoutMs: 2000, maxOutputTokens: 600 } } as const;
const prefix = '@@js\nconst [celsius, setCelsius] = useState(20);\n@@end\n' +
  '@@jsx\n<Slider label="摄氏" value={celsius} onChange={setCelsius} />\n@@end\n';
const broken = '@@js\nconst fahrenheit = celsius * 1.8 + ;\n@@end\n';
const view = '@@jsx\n<Value value={fahrenheit} unit="°F" />\n@@end\n';
const tail = '@@jsx\n<Text size="large" content="后续内容" />\n@@end\n';
const fixed = 'celsius * 1.8 + 32';

function channel() {
  const log: StreamMessage[] = [];
  const abort = new AbortController();
  return { log, abort, signal: abort.signal, end: vi.fn(), async send(m: StreamMessage) {
    expect(parseStreamMessage(m, live.answerId)).toEqual(m);
    log.push(m);
  } };
}
function latch() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readModelConfig).mockResolvedValue(settings);
});

it.each(['early', 'late'] as const)('runs one concurrent repair with %s result and preserves the latest input', async order => {
  const out = channel();
  const gate = latch();
  const allowTail = latch();
  const statuses = () => out.log.filter(m => m.type === 'repair.status').map(m => m.status);
  const snapshots = () => out.log.filter(m => m.type === 'program.snapshot').map(m => m.program);
  let premature = false;
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    await gate.promise;
    return { repairs: [{ id: targets[0].id, replacement: fixed }], usage: { input_tokens: 67, output_tokens: 12 } };
  });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + broken.slice(0, -6);
    premature = !!vi.mocked(requestRepair).mock.calls.length;
    yield broken.slice(-6);
    yield view;
    await allowTail.promise;
    yield tail;
  });
  const run = runAnswer(live, out);
  await vi.waitFor(() => expect(statuses()).toEqual(['pending']));
  expect(premature).toBe(false);
  expect(snapshots().at(-1)?.root.children?.map(n => n.type)).toEqual(['Slider']);
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  try {
    const initial = snapshots()[0];
    expect(await runtime.apply(initial)).toMatchObject({ status: 'committed' });
    const { nodeId, eventId } = initial.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 30 }, initial.version))
      .toMatchObject({ status: 'committed' });
    if (order === 'early') {
      gate.release();
      await vi.waitFor(() => expect(snapshots().at(-1)?.root.children?.map(n => n.type)).toEqual(['Slider', 'Value']));
      allowTail.release();
    } else {
      allowTail.release();
      await vi.waitFor(() => expect(snapshots().at(-1)?.root.children?.map(n => n.type)).toEqual(['Slider', 'Text']));
      gate.release();
    }
    await run;
    expect(statuses()).toEqual(['pending', 'candidate']);
    expect(requestRepair).toHaveBeenCalledTimes(1);
    const at = out.log.findIndex(m => m.type === 'repair.status' && m.status === 'candidate');
    expect(out.log.slice(at, at + 3)).toMatchObject([
      { inputTokens: 67, outputTokens: 12 }, { type: 'repair.records' }, { type: 'program.snapshot' },
    ]);
    expect(out.log.at(-1)?.type).toBe('answer.complete');
    const raw = out.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('');
    expect(raw).toBe(prefix + broken + view + tail);
    const records = out.log.filter(m => m.type === 'repair.records').at(-1)!.repairs;
    expect(records.map(r => r.method)).toEqual(['model', 'local']);
    expect(applyRepairRecords(raw, records)).toContain('size="lg"');
    for (const [i, program] of snapshots().entries()) {
      expect(program.version).toBe(i + 1);
      if (i) expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    }
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { id: nodeId, props: { value: 30 } }, { props: { value: 86 } }, { props: { content: '后续内容' } },
    ]);
  } finally {
    allowTail.release();
    gate.release();
    runtime.dispose();
  }
});

it('does not let newly eligible missing names displace the one request already in flight', async () => {
  const out = channel();
  const gate = latch();
  const missing = ['x', 'y', 'z'].map(v => '@@js\nconst ' + v + ' = celsius + typo;\n@@end\n').join('');
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + missing + broken + view;
    yield tail;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    await gate.promise;
    return { repairs: [{ id: targets[0].id, replacement: fixed }] };
  });
  const run = runAnswer(live, out);
  await vi.waitFor(() => expect(out.log.filter(m => m.type === 'program.snapshot').at(-1)?.program.root.children?.at(-1)?.type)
    .toBe('Text'));
  gate.release();
  await run;
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(out.log.filter(m => m.type === 'program.snapshot').at(-1)?.program.root.children?.map(n => n.type))
    .toEqual(['Slider', 'Value', 'Text']);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('cancels an unlimited repair when the main answer expires', async () => {
  const out = channel();
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { model: 'offline', maxTargets: 3 } });
  vi.mocked(streamModel).mockImplementation(async function* () { yield prefix + broken + view; });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, ____, signal) => {
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    throw signal.reason;
  });
  await runAnswer(live, out, 100);
  expect(requestRepair).toHaveBeenCalledOnce();
  expect(out.log.some(m => m.type === 'program.snapshot')).toBe(true);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型请求超时。' });
});

it.each(['cancel', 'timeout', 'reject', 'failure', 'off', 'local', 'unsafe'] as const)('fails safely: %s', async mode => {
  const out = channel();
  if (mode === 'off') vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: undefined });
  if (mode === 'timeout') vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...settings.repair, timeoutMs: 10 } });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + (mode === 'local' ? '' : mode === 'unsafe' ? '@@js\nconst v = window.location;\n@@end\n' : broken + view);
    yield tail;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets, signal) => {
    if (mode === 'cancel' || mode === 'timeout') {
      if (mode === 'cancel') out.abort.abort();
      if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      signal.throwIfAborted();
    }
    if (mode === 'failure') throw new RepairProviderError('upstream');
    return { repairs: [{ id: targets[0].id, replacement: 'fetch("bad")' }] };
  });
  await runAnswer(live, out);
  expect(out.end).toHaveBeenCalledOnce();
  expect(requestRepair).toHaveBeenCalledTimes(['off', 'local', 'unsafe'].includes(mode) ? 0 : 1);
  expect(out.log.some(m => m.type === 'repair.records' && m.repairs.some(r => r.method === 'model'))).toBe(false);
  if (mode === 'cancel') expect(out.log.at(-1)).toMatchObject({ type: 'repair.status', status: 'pending' });
  else if (mode === 'local') expect(out.log.at(-1)?.type).toBe('answer.complete');
  else if (mode === 'unsafe') expect(out.log.at(-1)?.type).toBe('answer.error');
  else {
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
    if (mode !== 'off') expect(out.log.filter(m => m.type === 'repair.status').at(-1)?.status)
      .toBe(mode === 'failure' ? 'failed' : mode === 'timeout' ? 'timeout' : 'rejected');
  }
});
