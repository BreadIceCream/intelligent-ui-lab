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
const batched = [
  { name: 'fahrenheit', expression: 'celsius * 1.8 +', replacement: fixed, unit: '°F' },
  { name: 'doubleReading', expression: 'celsius * 2 +', replacement: 'celsius * 2 + 5', unit: '倍' },
  { name: 'adjustedReading', expression: 'celsius -', replacement: 'celsius - 4', unit: '校正' },
  { name: 'futureReading', expression: 'celsius +', replacement: 'celsius + 10', unit: '备用' },
].map(spec => ({ ...spec, source:
  `@@js\nconst ${spec.name} = ${spec.expression} ;\n@@end\n` +
  `@@jsx\n<Value value={${spec.name}} unit="${spec.unit}" />\n@@end\n`,
}));
const batchSettings = { ...settings, repair: { ...settings.repair, maxTargets: 1, maxRequests: 3 } };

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

it('continues the same Markdown offset through an asynchronous repair candidate', async () => {
  const out = channel();
  const repair = latch();
  const resume = latch();
  const finish = latch();
  const first = '@@md\n开始\n@@end\n' + prefix + broken + view + '@@md\n已经';
  const last = '\n@@end\n';
  const previews = () => out.log.filter(event => event.type === 'markdown.delta');
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    await repair.promise;
    return { repairs: [{ id: target.id, replacement: fixed }] };
  });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield first;
    await resume.promise;
    yield '继续';
    await finish.promise;
    yield last;
  });

  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(previews()).toMatchObject([{ offset: 0, delta: '已经' }]));
    repair.release();
    await vi.waitFor(() => {
      const candidate = out.log.findIndex(event => event.type === 'repair.status' && event.status === 'candidate');
      expect(candidate).toBeGreaterThan(0);
      expect(out.log.slice(candidate, candidate + 3)).toMatchObject([
        { type: 'repair.status', status: 'candidate' }, { type: 'repair.records' }, { type: 'program.snapshot' },
      ]);
    });
    resume.release();
    await vi.waitFor(() => expect(previews()).toMatchObject([{ offset: 0, delta: '已经' }, { offset: 2, delta: '继续' }]));
    finish.release();
    await run;
    const programs = out.log.filter(event => event.type === 'program.snapshot');
    expect(programs).toHaveLength(3);
    expect(programs.at(-1)?.program.root.children?.at(-1)).toMatchObject({ type: 'Markdown', props: { content: '已经继续' } });
    expect(out.log.filter(event => event.type === 'model.delta').map(({ delta }) => delta).join('')).toBe(first + '继续' + last);
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.complete' });
  } finally {
    repair.release();
    resume.release();
    finish.release();
    await run;
  }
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
  vi.mocked(streamModel).mockImplementation(async function* (_request, _signal, _settings, onUsage) {
    yield prefix + broken.slice(0, -6);
    premature = !!vi.mocked(requestRepair).mock.calls.length;
    yield broken.slice(-6);
    yield view;
    await allowTail.promise;
    yield tail;
    onUsage?.({ input_tokens: 140, output_tokens: 45 });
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
    expect(out.log.at(-1)).toHaveProperty('usage', { inputTokens: 140, outputTokens: 45 });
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

it('publishes three cumulative batches with original offsets and preserves slider edits while the fourth target stays isolated', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const more = latch();
  const finish = latch();
  const gates = batched.slice(0, 3).map(() => latch());
  const snapshots = () => out.log.filter(m => m.type === 'program.snapshot').map(m => m.program);
  const candidates = () => out.log.filter(m => m.type === 'repair.status' && m.status === 'candidate');
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched[0].source;
    await more.promise;
    for (const target of batched.slice(1)) yield target.source;
    yield tail;
    await finish.promise;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    const index = vi.mocked(requestRepair).mock.calls.length - 1;
    expect(targets.map(target => target.source)).toEqual([batched[index].expression]);
    await gates[index].promise;
    return { repairs: [{ id: targets[0].id, replacement: batched[index].replacement }] };
  });

  let applied = 0;
  async function applyNewSnapshots() {
    for (const program of snapshots().slice(applied)) {
      expect(program.version).toBe(++applied);
      await expect(runtime.apply(program)).resolves.toEqual({ status: 'committed' });
    }
  }

  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(1));
    await applyNewSnapshots();
    const { nodeId, eventId } = snapshots()[0].bindings[0];
    const change = (value: number) => runtime.dispatch({ type: 'change', nodeId, eventId, value }, applied);
    await expect(change(30)).resolves.toEqual({ status: 'committed' });

    more.release();
    await vi.waitFor(() => expect(snapshots().at(-1)?.root.children?.map(node => node.type)).toEqual(['Slider', 'Text']));
    expect(requestRepair).toHaveBeenCalledTimes(1);
    expect(candidates()).toEqual([]);
    gates[0].release();
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(2));
    await applyNewSnapshots();
    expect(runtime.getSnapshot().outputs).toEqual({ fahrenheit: 86 });
    await expect(change(40)).resolves.toEqual({ status: 'committed' });

    gates[1].release();
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(3));
    gates[2].release();
    await vi.waitFor(() => expect(candidates()).toHaveLength(3));
    expect(out.log.some(message => message.type === 'answer.complete' || message.type === 'answer.error')).toBe(false);
    finish.release();
    await run;

    expect(requestRepair).toHaveBeenCalledTimes(3);
    const requested = vi.mocked(requestRepair).mock.calls.flatMap(call => call[3]);
    expect(new Set(requested.map(target => target.id)).size).toBe(3);
    expect(requested.map(target => target.source)).toEqual(batched.slice(0, 3).map(target => target.expression));
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status, count }) => [status, count]))
      .toEqual([['pending', 1], ['candidate', 1], ['pending', 1], ['candidate', 1], ['pending', 1], ['candidate', 1]]);
    const raw = out.log.filter(message => message.type === 'model.delta').map(message => message.delta).join('');
    expect(raw).toBe(prefix + batched.map(target => target.source).join('') + tail);
    for (const [index, candidate] of candidates().entries()) {
      const at = out.log.indexOf(candidate);
      const [records, snapshot] = out.log.slice(at + 1, at + 3);
      expect(records.type).toBe('repair.records');
      expect(snapshot.type).toBe('program.snapshot');
      if (records.type !== 'repair.records' || snapshot.type !== 'program.snapshot') throw new Error('缺少候选快照');
      expect(records.version).toBe(snapshot.program.version);
      const model = records.repairs.filter(record => record.method === 'model');
      expect(model.map(record => raw.slice(record.start, record.end)))
        .toEqual(batched.slice(0, index + 1).map(target => target.expression));
      expect(model.map(record => record.replacement)).toEqual(batched.slice(0, index + 1).map(target => target.replacement));
      expect(applyRepairRecords(raw, records.repairs)).toBe(prefix + batched.map((target, position) => position <= index
        ? target.source.replace(target.expression, target.replacement) : target.source).join('') + tail.replace('large', 'lg'));
    }
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
    await applyNewSnapshots();
    expect(runtime.getSnapshot()).toMatchObject({
      state: { celsius: 40 }, outputs: { fahrenheit: 104, doubleReading: 85, adjustedReading: 36 },
      tree: { children: [
        { id: nodeId, props: { value: 40, onChange: eventId } },
        { type: 'Value', props: { value: 104, unit: '°F' } },
        { type: 'Value', props: { value: 85, unit: '倍' } },
        { type: 'Value', props: { value: 36, unit: '校正' } },
        { type: 'Text', props: { content: '后续内容' } },
      ] },
    });
  } finally {
    more.release();
    finish.release();
    for (const gate of gates) gate.release();
    runtime.dispose();
    await run;
  }
});

it('allows a fourth independent batch when the configured budget permits it', async () => {
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...batchSettings.repair, maxRequests: 4 } });
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.map(item => item.source).join('');
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => ({
    repairs: [{ id: target.id, replacement: batched.find(item => item.expression === target.source)!.replacement }],
  }));
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledTimes(4);
  expect(out.log.filter(m => m.type === 'repair.records').at(-1)?.repairs).toHaveLength(4);
  expect(out.log.at(-1)?.type).toBe('answer.complete');
});

it('does not request a rejected target again when new content and another target arrive', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const more = latch();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched[0].source;
    await more.promise;
    yield tail;
    yield batched[1].source;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => ({
    repairs: [{ id: target.id, replacement: target.source === batched[1].expression ? batched[1].replacement : null }],
  }));
  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(out.log.some(message => message.type === 'repair.status' && message.status === 'rejected')).toBe(true));
    expect(requestRepair).toHaveBeenCalledOnce();
    more.release();
    await run;
    const requested = vi.mocked(requestRepair).mock.calls.flatMap(call => call[3]);
    expect(requested.map(target => target.source)).toEqual(batched.slice(0, 2).map(target => target.expression));
    expect(new Set(requested.map(target => target.id)).size).toBe(2);
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status))
      .toEqual(['pending', 'rejected', 'pending', 'candidate']);
    const records = out.log.filter(message => message.type === 'repair.records').at(-1)?.repairs;
    expect(records?.filter(record => record.method === 'model').map(record => record.replacement)).toEqual([batched[1].replacement]);
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
  } finally {
    more.release();
    await run;
  }
});

it('cancels the next batch without publishing its late result or starting a queued target', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const finish = latch();
  const late = latch();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.slice(0, 3).map(target => target.source).join('');
    await finish.promise;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    const batch = batched.find(candidate => candidate.expression === target.source)!;
    if (batch === batched[1]) await late.promise;
    return { repairs: [{ id: target.id, replacement: batch.replacement }] };
  });
  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(2));
    const signal = vi.mocked(requestRepair).mock.calls[1][4];
    expect(signal.aborted).toBe(false);
    out.abort.abort();
    expect(signal.aborted).toBe(true);
    const beforeLateResult = out.log.slice();
    late.release();
    finish.release();
    await run;
    expect(requestRepair).toHaveBeenCalledTimes(2);
    expect(out.log).toEqual(beforeLateResult);
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status))
      .toEqual(['pending', 'candidate', 'pending']);
    expect(out.log.filter(message => message.type === 'program.snapshot').at(-1)?.program.outputs).toEqual(['fahrenheit']);
    expect(out.end).toHaveBeenCalledOnce();
  } finally {
    late.release();
    finish.release();
    await run;
  }
});

it('halts the remaining batch budget after an upstream request fails', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.slice(0, 2).map(target => target.source).join('');
    yield tail;
  });
  vi.mocked(requestRepair).mockRejectedValue(new RepairProviderError('upstream'));
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledOnce();
  expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status)).toEqual(['pending', 'failed']);
  expect(out.log.filter(message => message.type === 'program.snapshot').at(-1)?.program.root.children?.map(node => node.type))
    .toEqual(['Slider', 'Text']);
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
