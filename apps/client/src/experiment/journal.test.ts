import type { ProgramSnapshot, StreamMessage, UINode } from '@iui/protocol';
import type { RuntimeSnapshot } from '@iui/runtime';
import { expect, it, vi } from 'vitest';
import { ExperimentJournal, serializeReplay, serializeSummary, summarizeExperiment } from './journal';
import { maxExperimentBytes, maxExperimentOperations, maxExperimentSteps } from './types';

const answerId = 'private-answer-id';
const envelope = { schemaVersion: 1, answerId } as const;
const meta = { answerId, mode: 'live', protocol: 'legacy' } as const;
const start = { ...envelope, type: 'answer.start' } as const;
const delta = { ...envelope, type: 'model.delta', delta: 'private-model-output' } as const;
const complete = { ...envelope, type: 'answer.complete', usage: { inputTokens: 0, outputTokens: 10 } } as const;
const tree: UINode = { id: 'root', type: 'Box', props: {}, children: [] };
const program: ProgramSnapshot = {
  ...envelope, schemaVersion: 2, version: 1, source: `return { $ui: ${JSON.stringify(tree)} }; // private-source`,
  outputs: [], states: {}, bindings: [], collections: {}, regions: [], sites: [{ id: tree.id, type: tree.type, fields: [] }],
};
const event = { type: 'input', nodeId: 'private-node', eventId: 'e1', value: 'private-user-input' } as const;
const diagnostic = { answerId, version: 1, phase: 'tree', path: '$.props', message: 'private-rejection' } as const;

function snapshot(overrides: Partial<RuntimeSnapshot> = {}): RuntimeSnapshot {
  return {
    answerId, version: 1, stateRevision: 0, eventCount: 0, lastEvent: null, state: {}, outputs: {}, program,
    tree, diagnostic: null, visualRecoveryCount: 0, visualRecoveries: [], ...overrides,
  };
}

function committed(overrides: Partial<RuntimeSnapshot> = {}, durationMs = 3) {
  return { result: { status: 'committed' } as const, snapshot: snapshot(overrides), durationMs };
}

it('忽略临时正文和查阅开始信号，保留记录和统计', () => {
  const journal = new ExperimentJournal({ ...meta, protocol: 'cfg' });
  journal.stream(start);
  const before = journal.getSnapshot();
  journal.stream({ ...envelope, type: 'markdown.delta', offset: 0, delta: '临时正文' }, committed());
  journal.stream({ ...envelope, type: 'model.lookup.start' });
  expect(journal.getSnapshot()).toBe(before);
  journal.stream(complete);
  journal.finish('complete');
  const record = journal.getSnapshot();
  expect(record.steps).toHaveLength(2);
  expect(summarizeExperiment(record).programs).toEqual({ committed: 0, rejected: 0, ignored: 0 });
  expect(serializeReplay(record)).not.toContain('临时正文');
  expect(serializeReplay(record)).not.toContain('model.lookup.start');
});

it('记录初始化和跨版本差分、拒绝与终态后操作，导出时区分私有和脱敏信息', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    const journal = new ExperimentJournal(meta);
    journal.stream(start);
    journal.stream(delta);
    now.mockReturnValue(125);
    const initial = { hidden: { name: 'private-state' }, old: true, number: 0 };
    journal.stream({ ...envelope, type: 'program.snapshot', program }, committed({ state: initial }));
    const before = journal.getSnapshot();
    expect(journal.getSnapshot()).toBe(before);
    expect(before.steps[2].result).toMatchObject({ changes: initial, removed: [], durationMs: 3 });
    expect(() => serializeReplay(before)).toThrow(/生成结束/);

    const update = { hidden: { name: 'private-state' }, number: -0 };
    now.mockReturnValue(140);
    journal.stream({ ...envelope, type: 'program.snapshot', program: { ...program, version: 2 } }, committed({
      version: 2, state: update, visualRecoveryCount: 1,
      visualRecoveries: [{ nodeId: 'private-location', component: 'Badge', prop: 'tone', code: 'visual.omit' }],
    }));
    journal.stream({ ...envelope, type: 'diagnostic', stage: 'private-stage', line: 1, message: 'private-diagnostic' });
    journal.stream(complete);
    now.mockReturnValue(160);
    journal.finish('complete');
    now.mockReturnValue(180);
    journal.input(event, 2, { result: { status: 'rejected', diagnostic }, snapshot: snapshot({ version: 2, state: update }), durationMs: 2 });
    now.mockReturnValue(202);
    journal.input(event, 2, committed({ version: 2, state: { ...update, note: event.value }, stateRevision: 1, eventCount: 1 }));

    const record = journal.getSnapshot();
    expect(record).toMatchObject({ phase: 'complete', elapsedMs: 60 });
    expect(before.steps).toHaveLength(3);
    expect(record.steps[3].result).toMatchObject({ changes: { number: -0 }, removed: ['old'], visualRecoveryCount: 1 });
    expect(Object.keys(record.steps[3].result!.changes)).toEqual(['number']);
    expect(record.steps.slice(-2)).toMatchObject([
      { kind: 'input', atMs: 80, version: 2, result: { status: 'rejected', diagnostic: 'tree', changes: {}, removed: [] } },
      { kind: 'input', atMs: 102, version: 2, result: { status: 'committed', changes: { note: event.value } } },
    ]);
    expect(summarizeExperiment(record)).toMatchObject({
      programs: { committed: 2 }, inputs: { committed: 1, rejected: 1 }, diagnostics: { tree: 1, stream: 1 },
      firstCommitMs: 25, elapsedMs: 60, version: 2, stateRevision: 1, eventCount: 1,
      mainUsage: { inputTokens: 0, outputTokens: 10 }, totalUsage: { inputTokens: 0, outputTokens: 10 },
    });
    const summary = serializeSummary(record);
    expect(summary).not.toContain('private-');
    expect(summary).not.toContain('changes');
    expect(summary).not.toContain('steps');
    const replay = serializeReplay(record);
    expect(JSON.parse(replay)).toEqual(record);
    expect(replay).toContain('private-model-output');
    expect(replay).toContain('private-user-input');
    expect(replay).not.toContain('private-rejection');
    expect(Object.is(JSON.parse(replay).steps[3].result.changes.number, -0)).toBe(true);
  } finally { now.mockRestore(); }
});

it('主请求与修复批次分别计数，并区分零、部分与完整用量', () => {
  const journal = new ExperimentJournal(meta);
  const repair = { ...envelope, type: 'repair.status', count: 2, elapsedMs: 0 } as const;
  journal.stream(start);
  journal.stream({ ...repair, status: 'pending' });
  journal.stream({ ...repair, status: 'candidate', count: 1, elapsedMs: 15, inputTokens: 0, outputTokens: 6 });
  journal.stream({ ...envelope, type: 'program.snapshot', program }, committed());
  journal.stream({ ...repair, status: 'pending' });
  journal.stream({ ...repair, status: 'failed', elapsedMs: 10, inputTokens: 8 });
  journal.stream(complete);
  journal.finish('complete');
  expect(summarizeExperiment(journal.getSnapshot())).toMatchObject({
    mainUsage: { inputTokens: 0, outputTokens: 10 }, totalUsage: null,
    repairBatches: [
      { status: 'applied', count: 1, elapsedMs: 15, inputTokens: 0, outputTokens: 6 },
      { status: 'failed', count: 2, elapsedMs: 10, inputTokens: 8 },
    ],
  });
  const completeJournal = new ExperimentJournal(meta);
  completeJournal.stream(start);
  completeJournal.stream({ ...repair, status: 'pending' });
  completeJournal.stream({ ...repair, status: 'rejected', elapsedMs: 10, inputTokens: 8, outputTokens: 0 });
  completeJournal.stream(complete);
  completeJournal.finish('complete');
  expect(summarizeExperiment(completeJournal.getSnapshot())).toMatchObject({
    mainUsage: { inputTokens: 0, outputTokens: 10 }, totalUsage: { inputTokens: 8, outputTokens: 10 },
    repairBatches: [{ status: 'rejected', inputTokens: 8, outputTokens: 0 }],
  });
  const mock = new ExperimentJournal({ ...meta, mode: 'mock' });
  mock.stream(start);
  mock.stream({ ...envelope, type: 'answer.complete' });
  mock.finish('complete');
  expect(summarizeExperiment(mock.getSnapshot())).toMatchObject({ mainUsage: null, totalUsage: null, repairBatches: [] });
});

it('查阅的组件名单和回执不可变，脱敏摘要仅保留各批的公开数据', () => {
  const journal = new ExperimentJournal(meta);
  const components: ['Slider'] = ['Slider'];
  const usage = { inputTokens: 12, outputTokens: 0 };
  journal.stream(start);
  journal.stream({ ...envelope, type: 'model.lookup', components, elapsedMs: 11, usage });
  const before = journal.getSnapshot();
  components.push('Slider');
  usage.inputTokens = 100;
  journal.stream({ ...envelope, type: 'model.lookup', components: ['Value'], elapsedMs: 0 });
  journal.stream(delta);
  journal.stream(complete);
  journal.finish('complete');

  const expectedLookup = { components: ['Slider'], elapsedMs: 11, usage: { inputTokens: 12, outputTokens: 0 } };
  expect(summarizeExperiment(before).lookupBatches).toEqual([expectedLookup]);
  const finished = journal.getSnapshot();
  const summary = summarizeExperiment(finished);
  const saved = JSON.parse(serializeReplay(finished));
  expect(saved.steps[1].message).toEqual({ ...envelope, type: 'model.lookup', ...expectedLookup });
  expect(summary.lookupBatches).toEqual([expectedLookup, { components: ['Value'], elapsedMs: 0 }]);
  expect(summary.mainUsage).toEqual(complete.usage);
  expect(summary.totalUsage).toBeNull();
  const step = finished.steps[1];
  if (step.kind !== 'stream' || step.message.type !== 'model.lookup') throw new Error('缺少查阅帧。');
  for (const batch of [step.message, summary.lookupBatches[0]]) {
    expect(Object.isFrozen(batch) && Object.isFrozen(batch.components) && Object.isFrozen(batch.usage)).toBe(true);
  }
  expect(Object.isFrozen(summary.lookupBatches)).toBe(true);
  const exported = serializeSummary(finished);
  expect(JSON.parse(exported).lookupBatches).toEqual(summary.lookupBatches);
  expect(exported).not.toContain(answerId);
  expect(exported).not.toContain(delta.delta);
});

it.each([
  { outputTokens: Number.MAX_SAFE_INTEGER - 10, expected: { inputTokens: 0, outputTokens: Number.MAX_SAFE_INTEGER } },
  { outputTokens: Number.MAX_SAFE_INTEGER - 9, expected: null },
])('用量合计验证安全整数边界（$outputTokens）', ({ outputTokens, expected }) => {
  const journal = new ExperimentJournal(meta);
  journal.stream(start);
  journal.stream({
    ...envelope, type: 'model.lookup', components: ['Slider'], elapsedMs: 1, usage: { inputTokens: 0, outputTokens },
  });
  journal.stream(complete);
  journal.finish('complete');
  expect(summarizeExperiment(journal.getSnapshot()).totalUsage).toEqual(expected);
});

it('脱敏摘要只导出修复原因计数，原文位置只保留在本地回放', () => {
  const journal = new ExperimentJournal(meta);
  journal.stream(start);
  journal.stream(delta);
  const disabled = { ...envelope, type: 'repair.decision', reason: 'disabled', line: 1, column: 3 } as const;
  const budget = { ...disabled, reason: 'budget', column: 6 } as const;
  journal.stream(disabled);
  journal.stream({ ...disabled, column: 9 });
  journal.stream(budget);
  journal.stream(complete);
  journal.finish('complete');
  const record = journal.getSnapshot();
  const summary = serializeSummary(record);
  expect(JSON.parse(summary)).toMatchObject({
    repairDecisions: { disabled: 2, budget: 1 }, repairBatches: [],
    mainUsage: { inputTokens: 0, outputTokens: 10 }, totalUsage: { inputTokens: 0, outputTokens: 10 },
  });
  for (const secret of [delta.delta, answerId, '"line"', '"column"']) expect(summary).not.toContain(secret);
  expect(JSON.parse(serializeReplay(record)).steps.map((step: { message: StreamMessage }) => step.message)).toEqual([
    start, delta, disabled, { ...disabled, column: 9 }, budget, complete,
  ]);
});

it.each(['steps', 'operations', 'bytes'] as const)('限制 %s 并在截断后保留用量和操作汇总', limit => {
  const journal = new ExperimentJournal(meta);
  journal.stream(start);
  if (limit === 'operations') {
    for (let i = 0; i <= maxExperimentOperations; i++) journal.input(event, 1, committed());
    expect(journal.getSnapshot().steps).toHaveLength(maxExperimentOperations + 1);
  } else {
    const item: StreamMessage = limit === 'bytes' ? { ...delta, delta: '字'.repeat(20_000) } : delta;
    const count = limit === 'steps' ? maxExperimentSteps : Math.ceil(maxExperimentBytes / 60_000);
    for (let i = 0; i < count; i++) journal.stream(item);
    if (limit === 'steps') expect(journal.getSnapshot().steps).toHaveLength(maxExperimentSteps);
    else expect(new TextEncoder().encode(JSON.stringify(journal.getSnapshot())).byteLength).toBeLessThanOrEqual(maxExperimentBytes);
  }
  const before = journal.getSnapshot();
  journal.stream(complete);
  journal.finish('complete');
  journal.input(event, 1, committed({ stateRevision: 21, eventCount: 21 }));
  const record = journal.getSnapshot();
  expect(record).toMatchObject({ truncated: true, phase: 'complete' });
  expect(record.steps).toHaveLength(before.steps.length);
  expect(() => serializeReplay(record)).toThrow(/截断/);
  expect(summarizeExperiment(record)).toMatchObject({
    mainUsage: { inputTokens: 0, outputTokens: 10 }, stateRevision: 21, eventCount: 21,
    inputs: { committed: limit === 'operations' ? maxExperimentOperations + 2 : 1 },
  });
});

it('原文帧保留转义、分开的代理字符、空白、长文本和不可变边界', () => {
  const parts = ['"\\\n', '\ud83d', '\udce6', ' \t', '汉字'.repeat(3000)];
  const journal = new ExperimentJournal(meta);
  journal.stream(start);
  for (const text of parts) journal.stream({ ...delta, delta: text });
  journal.stream(complete);
  journal.finish('complete');
  const record = journal.getSnapshot();
  const saved = JSON.parse(serializeReplay(record));
  expect(saved.steps.slice(1, -1).map((step: { message: { delta: string } }) => step.message.delta)).toEqual(parts);
  expect(record.steps.every(step => Object.isFrozen(step) && step.kind === 'stream' && Object.isFrozen(step.message))).toBe(true);
});

it('批量通知订阅，并隔离突变输入和同名的另一轮记录', async () => {
  vi.useFakeTimers();
  try {
    const journal = new ExperimentJournal(meta);
    const other = new ExperimentJournal(meta);
    const listener = vi.fn();
    const unsubscribe = journal.subscribe(listener);
    const mutable: Extract<StreamMessage, { type: 'model.delta' }> = { ...delta };
    journal.stream(start);
    journal.stream(mutable);
    mutable.delta = 'tampered';
    journal.stream({ ...delta, answerId: 'foreign-answer' });
    await vi.advanceTimersByTimeAsync(20);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(journal.getSnapshot().steps).toMatchObject([{ message: start }, { message: delta }]);
    expect(other.getSnapshot().steps).toEqual([]);
    unsubscribe();
    journal.finish('cancelled');
    journal.stream(complete);
    expect(journal.getSnapshot().steps).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(20);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
