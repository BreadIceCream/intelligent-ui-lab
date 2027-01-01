import type { ProgramSnapshot, StateValue, UINode } from '@iui/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { authorProgram } from '../../../fixtures/author-program';
import { dualAnswerReplay, failureReplay, temperatureReplay } from '../../../fixtures/runtime';
import { runtimeFailureCases, temperatureReplayPlans } from '../../../fixtures/runtime-authoring';
import { RuntimeController, type RuntimeSnapshot } from './controller';
import type { ExecutionEngine, OutputValues, Values } from './engine';
import { createQuickJSEngine } from './quickjs';

const [v1, v2, v3, v4] = temperatureReplay;
const [, v2Plan] = temperatureReplayPlans;
const actionSource = 'return { s1: state.$event, count: state.count + 1 };';
const actionProgram = {
  ...v2,
  states: { ...v2.states, count: 0, unrelated: 0 },
  bindings: [{ nodeId: 'n2', eventId: 'event_1', state: 's1', action: { source: actionSource, writes: ['s1', 'count'] } }],
};

function change(value: number) {
  return { type: 'change', nodeId: 'n2', eventId: 'event_1', value } as const;
}

let quickjs: ExecutionEngine;
beforeAll(async () => { quickjs = await createQuickJSEngine(); });
afterAll(() => quickjs.dispose());

const evaluateProgram: ExecutionEngine['evaluate'] = (...args) => quickjs.evaluate(...args);

function evaluateSnapshot(program: ProgramSnapshot, state: Values) {
  return evaluateProgram(program.source, state, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' });
}

function fakeEngine(evaluate: ExecutionEngine['evaluate'] = evaluateProgram) {
  return { evaluate: vi.fn(evaluate), dispose: vi.fn() };
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function findNode(root: UINode | null, id: string): UINode | undefined {
  if (root?.id === id) return root;
  for (const child of root?.children ?? []) {
    const match = findNode(child, id);
    if (match !== undefined) return match;
  }
  return undefined;
}

describe('RuntimeController', () => {
  it('publishes the current user input and the first derived readout with each atomic commit', async () => {
    const engine = fakeEngine();
    const controller = new RuntimeController(v1.answerId, engine);
    const observed: RuntimeSnapshot[] = [];
    const unsubscribe = controller.subscribe(() => observed.push(controller.getSnapshot()));
    expect(controller.getSnapshot()).toMatchObject({ version: 0, tree: null, program: null, state: {}, diagnostic: null });

    for (const program of [v1, v2]) expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(await controller.setState('s1', 30)).toEqual({ status: 'committed' });
    for (const program of [v3, v4]) expect(await controller.apply(program)).toEqual({ status: 'committed' });

    expect(observed.map(({ version, stateRevision, state, tree, outputs }) => [
      version, stateRevision, state.s1, findNode(tree, 'n2')?.props, outputs.fahrenheit,
    ])).toEqual([
      [1, 0, undefined, undefined, undefined],
      [2, 0, 20, expect.objectContaining({ value: 20 }), undefined],
      [2, 1, 30, expect.objectContaining({ value: 30 }), undefined],
      [3, 1, 30, expect.objectContaining({ value: 30 }), 86],
      [4, 1, 30, expect.objectContaining({ value: 30 }), 86],
    ]);
    expect(findNode(observed[3].tree, 'fahrenheit-value')).toBeUndefined();
    expect(findNode(observed[4].tree, 'fahrenheit-value')?.props).toMatchObject({ value: 86, unit: '°F' });
    expect(observed[4].program).toMatchObject({ states: { s1: v4.states.s1 } });
    expect(observed[4].program?.source).toBe(v4.source);
    unsubscribe();
    await controller.setState('s1', 100);
    expect(observed).toHaveLength(5);
    expect(findNode(controller.getSnapshot().tree, 'fahrenheit-value')?.props).toMatchObject({ value: 212 });
  });

  it('ignores duplicate and stale snapshots before trying their bodies and permits a version jump', async () => {
    const engine = fakeEngine();
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v2);
    await controller.setState('s1', 30);
    const current = controller.getSnapshot();

    expect(await controller.apply(v2)).toEqual({ status: 'ignored' });
    expect(await controller.apply({ ...v1, source: 'throw Error();' })).toEqual({ status: 'ignored' });
    expect(engine.evaluate).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toBe(current);

    expect(await controller.apply({ ...v4, version: 5 })).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ version: 5, state: { s1: 30 }, outputs: { fahrenheit: 86 } });
  });

  it('publishes a first-load diagnostic for an incompatible format or answer without evaluating the body', async () => {
    const engine = fakeEngine();
    const controller = new RuntimeController(v1.answerId, engine);
    expect(await controller.apply(runtimeFailureCases.wrongSchema)).toMatchObject({
      status: 'rejected', diagnostic: { answerId: v1.answerId, version: 1, phase: 'program', path: '$.schemaVersion' },
    });
    expect(await controller.apply(runtimeFailureCases.foreignAnswer)).toMatchObject({
      status: 'rejected', diagnostic: { answerId: v1.answerId, version: 1, phase: 'program', path: '$.answerId' },
    });
    expect(controller.getSnapshot()).toMatchObject({ version: 0, program: null, tree: null });
    expect(engine.evaluate).not.toHaveBeenCalled();

    expect(await controller.apply(v1)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot().diagnostic).toBeNull();
  });

  it('rejects a retained type or range conflict, and resets a slot only after its removal commits', async () => {
    const controller = new RuntimeController(v1.answerId, fakeEngine());
    await controller.apply(v2);
    await controller.setState('s1', 30);
    const activeTree = controller.getSnapshot().tree;

    expect(await controller.apply({ ...v1, version: 3, states: { s1: 'new type' } })).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'state', version: 3, stateId: 's1' },
    });
    const smallerRange = authorProgram({
      ...v2Plan,
      version: 3,
      root: {
        ...v2Plan.root,
        children: v2Plan.root.children.map((node) => node.id === 'n2' ? { ...node, props: { ...node.props, max: 25 } } : node),
      },
    });
    expect(await controller.apply(smallerRange)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'tree', version: 3, nodeId: 'n2' },
    });
    expect(controller.getSnapshot().tree).toBe(activeTree);
    expect(controller.getSnapshot().state).toEqual({ s1: 30 });

    expect(await controller.apply({ ...v1, version: 3 })).toEqual({ status: 'committed' });
    expect(Object.hasOwn(controller.getSnapshot().state, 's1')).toBe(false);
    expect(await controller.apply({ ...v2, version: 4, states: { s1: 25 } })).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 25 }, diagnostic: null });
  });

  it('does not publish new state or bindings from a failed program and permits the same version to recover', async () => {
    const engine = fakeEngine();
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(failureReplay.initial);
    await controller.setState('s1', 30);
    const before = controller.getSnapshot();

    expect(await controller.apply(failureReplay.failure)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'output', version: 3 },
    });
    expect(controller.getSnapshot()).toMatchObject({ version: 2, state: { s1: 30 } });
    expect(controller.getSnapshot().program).toBe(before.program);
    expect(controller.getSnapshot().tree).toBe(before.tree);
    expect(Object.hasOwn(controller.getSnapshot().state, 'showDetails')).toBe(false);

    await controller.setState('s1', 35);
    expect(await controller.apply(failureReplay.recovered)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({
      version: 3, state: { s1: 35, showDetails: false }, outputs: { fahrenheit: 95 }, diagnostic: null,
    });
    expect(controller.getSnapshot().program?.bindings).toContainEqual({ nodeId: 'n2', eventId: 'event_refined', state: 's1' });
  });

  it('rechecks a candidate and publishes only the new readout when a local write is pending', async () => {
    const calculating = deferred<void>();
    const candidateResult = deferred<Values>();
    const writing = deferred<void>();
    const inputResult = deferred<Values>();
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (source === v4.source && state.s1 === 30) {
        calculating.resolve(undefined);
        return candidateResult.promise;
      }
      if (source === v2.source && state.s1 === 35) {
        writing.resolve(undefined);
        return inputResult.promise;
      }
      return evaluateProgram(source, state, outputs, kinds);
    });
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v2);
    await controller.setState('s1', 30);
    const published: RuntimeSnapshot[] = [];
    controller.subscribe(() => published.push(controller.getSnapshot()));

    const apply = controller.apply(v4);
    await calculating.promise;
    const write = controller.setState('s1', 35);
    await writing.promise;
    candidateResult.resolve(await evaluateSnapshot(v4, { s1: 30 }));
    expect(controller.getSnapshot()).toMatchObject({ version: 2, state: { s1: 30 } });
    inputResult.resolve(await evaluateSnapshot(v2, { s1: 35 }));

    expect(await write).toEqual({ status: 'committed' });
    expect(await apply).toEqual({ status: 'committed' });
    expect(published.map(({ version, state, outputs }) => [version, state.s1, outputs.fahrenheit])).toEqual([
      [2, 35, undefined], [4, 35, 95],
    ]);
  });

  it('ignores an aborted candidate without disposing the committed answer', async () => {
    const started = deferred<void>();
    const late = deferred<Values>();
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (source === v4.source) {
        started.resolve(undefined);
        return late.promise;
      }
      return evaluateProgram(source, state, outputs, kinds);
    });
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v2);
    const abort = new AbortController();
    const pending = controller.apply(v4, abort.signal);
    await started.promise;
    abort.abort();

    expect(await pending).toEqual({ status: 'ignored' });
    expect(await controller.setState('s1', 35)).toEqual({ status: 'committed' });
    late.resolve(await evaluateSnapshot(v4, { s1: 20 }));
    expect(await controller.apply(v4, abort.signal)).toEqual({ status: 'ignored' });
    expect(controller.getSnapshot()).toMatchObject({ version: 2, state: { s1: 35 }, diagnostic: null });
    expect(engine.dispose).not.toHaveBeenCalled();
  });

  it('never publishes a late result or error once a newer version has committed', async () => {
    const started = deferred<void>();
    const late = deferred<Values>();
    const source = 'return { fahrenheit: 0 };';
    const engine = fakeEngine(async (...args) => {
      if (args[0] === source) {
        started.resolve(undefined);
        return late.promise;
      }
      return evaluateProgram(...args);
    });
    const controller = new RuntimeController(v1.answerId, engine);
    const older = controller.apply({ ...v3, source });
    await started.promise;
    await controller.apply(v4);
    const latest = controller.getSnapshot();
    late.resolve({ fahrenheit: Infinity });

    expect(await older).toEqual({ status: 'ignored' });
    expect(controller.getSnapshot()).toBe(latest);
  });

  it('serializes local writes and rolls back an unsuccessful write without blocking later input', async () => {
    const engine = fakeEngine(async (...args) => {
      const values = await evaluateProgram(...args);
      return args[1].s1 === 40 ? { ...values, fahrenheit: Infinity } : values;
    });
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v4);
    const revisions: Array<[number, StateValue]> = [];
    controller.subscribe(() => {
      const { state, stateRevision } = controller.getSnapshot();
      revisions.push([stateRevision, state.s1]);
    });

    const writes = await Promise.all([30, 40, 35].map((value) => controller.setState('s1', value)));
    expect(writes.map(({ status }) => status)).toEqual(['committed', 'rejected', 'committed']);
    expect(revisions).toEqual([[1, 30], [1, 30], [2, 35]]);
    const active = controller.getSnapshot();
    expect(active).toMatchObject({ version: 4, stateRevision: 2, state: { s1: 35 }, diagnostic: null });

    for (const value of ['35', NaN]) expect(await controller.setState('s1', value)).toMatchObject({ status: 'rejected' });
    expect(await controller.setState('not-declared', true)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'state', stateId: 'not-declared' },
    });
    expect(engine.evaluate).toHaveBeenCalledTimes(4);
    expect(await controller.setState('s1', 101)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'tree', path: '$.root.children[2].props.value', stateId: 's1', nodeId: 'n2' },
    });
    expect(controller.getSnapshot().tree).toBe(active.tree);
    expect(controller.getSnapshot().state).toBe(active.state);
  });

  it.each([
    { raw: {}, phase: 'output' },
    { raw: { fahrenheit: 86, undeclared: true }, phase: 'output' },
    { raw: { fahrenheit: null }, phase: 'output' },
    { raw: { fahrenheit: '温'.repeat(23000) }, phase: 'output' },
  ])('validates engine output before version and tree publication ($phase)', async ({ raw, phase }) => {
    const engine = fakeEngine(async (...args) => {
      const { $ui } = await evaluateProgram(...args);
      return { ...raw, $ui } as Values;
    });
    const controller = new RuntimeController(v1.answerId, engine);
    expect(await controller.apply(v4)).toMatchObject({ status: 'rejected', diagnostic: { phase, version: 4 } });
    expect(controller.getSnapshot()).toMatchObject({ version: 0, program: null, tree: null, state: {} });
  });

  it('validates tree fields separately from well-formed named outputs', async () => {
    const source = v4.source.replace('state.s1 * 1.8 + 32', "'无效读数'");
    const controller = new RuntimeController(v4.answerId, fakeEngine());
    expect(await controller.apply({ ...v4, source })).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'tree', nodeId: 'fahrenheit-value', version: 4 },
    });
    expect(controller.getSnapshot()).toMatchObject({ version: 0, program: null, tree: null, state: {} });
  });

  it('ignores output accessors and keeps underlying engine exceptions out of diagnostics', async () => {
    const getter = vi.fn(() => 86);
    const engine = fakeEngine();
    const { $ui } = await evaluateSnapshot(v4, v4.states);
    engine.evaluate.mockResolvedValueOnce(Object.defineProperty({ $ui }, 'fahrenheit', { get: getter, enumerable: true }));
    engine.evaluate.mockRejectedValueOnce(new Error('private adapter detail'));
    const controller = new RuntimeController(v1.answerId, engine);

    expect(await controller.apply(v4)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
    expect(getter).not.toHaveBeenCalled();
    expect(await controller.apply(v4)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation', path: '$.source' } });
    expect(JSON.stringify(controller.getSnapshot().diagnostic)).not.toContain('private adapter detail');
    expect(await controller.apply(v4)).toEqual({ status: 'committed' });
  });

  it('复核引擎返回的集合，跳过读取器并冻结独立副本', async () => {
    const program = authorProgram({
      ...v2Plan, version: 3, source: 'return { rows: [[String(state.s1)]] };', outputs: ['rows'],
      root: { ...v2Plan.root, children: [...v2Plan.root.children, {
        id: 'table', type: 'Table', props: { caption: '温度', columns: ['读数'], rows: [['示例']] },
      }] },
      targets: [...v2Plan.targets, { nodeId: 'table', prop: 'rows', output: 'rows' }],
    });
    const engine = fakeEngine();
    const controller = new RuntimeController(v1.answerId, engine);
    const rawRows = [['20']];
    const kinds = { rows: 'string[][]', $ui: 'ui' } as const;
    const expectedOutputs = ['rows', '$ui'];
    const { $ui } = await evaluateProgram(program.source, { s1: 20 }, expectedOutputs, kinds);
    engine.evaluate.mockResolvedValueOnce({ rows: rawRows, $ui });
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(engine.evaluate).toHaveBeenCalledWith(program.source, { s1: 20 }, expectedOutputs, kinds);
    const previous = controller.getSnapshot();
    expect(previous.outputs.rows).toEqual([['20']]);
    expect(Object.isFrozen(previous.outputs.rows)).toBe(true);
    expect(Object.isFrozen((previous.outputs.rows as string[][])[0])).toBe(true);
    rawRows[0][0] = 'mutated';
    expect(previous.outputs.rows).toEqual([['20']]);

    const getter = vi.fn(() => '不可读取');
    const malicious = [
      { rows: [Object.defineProperty(['cell'], 0, { get: getter })] },
      { rows: Object.defineProperty([['cell']], 'toJSON', { get: getter }) },
      { rows: [[, 'cell']] },
      { rows: [[NaN]] },
      { rows: [[['too deep']]] },
      { rows: [Object.assign(Object.create(null), { 0: 'cell', length: 1 })] },
      { rows: [['汉'.repeat(21850)]] },
      { rows: [['cell']], ['__proto__']: { polluted: true } },
    ];
    for (const raw of malicious) {
      engine.evaluate.mockResolvedValueOnce({ ...raw, $ui } as OutputValues);
      expect(await controller.setState('s1', 30)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
      const after = controller.getSnapshot();
      expect(after.state).toBe(previous.state);
      expect(after.outputs).toBe(previous.outputs);
      expect(after.tree).toBe(previous.tree);
    }
    expect(getter).not.toHaveBeenCalled();

    engine.evaluate.mockImplementationOnce(async (_source, _state, _outputs, kinds) => {
      Object.assign(kinds!, { rows: 'number[]' });
      return { rows: [30], $ui };
    });
    expect(await controller.setState('s1', 30)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
    expect(controller.getSnapshot().state).toBe(previous.state);
    expect(await controller.setState('s1', 30)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ outputs: { rows: [['30']] }, state: { s1: 30 }, diagnostic: null });
    controller.dispose();
  });

  it('provides copies to the engine and publishes immutable state, program and tree data', async () => {
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      const result = await evaluateProgram(source, state, outputs, kinds);
      Object.assign(state, { s1: 99 });
      Array.prototype.push.call(outputs, 'undeclared');
      return result;
    });
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v4);
    const { state, program, tree, outputs } = controller.getSnapshot();
    expect(state).toEqual({ s1: 5 });
    expect(program?.outputs).toEqual(['fahrenheit']);
    expect(outputs).toEqual({ fahrenheit: 41 });
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(program?.outputs)).toBe(true);
    expect(Object.isFrozen(findNode(tree, 'n2')?.props)).toBe(true);
  });

  it('isolates same-named slots and cancels pending work and subscriptions when disposed', async () => {
    const started = deferred<void>();
    const late = deferred<Values>();
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (outputs.includes('fahrenheit')) {
        started.resolve(undefined);
        return late.promise;
      }
      return evaluateProgram(source, state, outputs, kinds);
    });
    const a = new RuntimeController(dualAnswerReplay.A[0].answerId, engine);
    const b = new RuntimeController(dualAnswerReplay.B[0].answerId, fakeEngine());
    await a.apply(dualAnswerReplay.A[1]);
    await b.apply(dualAnswerReplay.B[1]);
    await a.setState('s1', 30);
    const untouched = b.getSnapshot();
    const observe = vi.fn();
    a.subscribe(observe);
    const pending = a.apply(dualAnswerReplay.A[3]);
    await started.promise;
    a.dispose();
    a.dispose();

    expect(await pending).toEqual({ status: 'ignored' });
    expect(await a.setState('s1', 35)).toEqual({ status: 'ignored' });
    expect(await a.apply(dualAnswerReplay.A[1])).toEqual({ status: 'ignored' });
    const replacement = new RuntimeController(a.answerId, fakeEngine());
    await replacement.apply(dualAnswerReplay.A[1]);
    late.resolve(await evaluateSnapshot(v4, { s1: 30 }));

    expect(engine.dispose).toHaveBeenCalledTimes(1);
    expect(a.getSnapshot()).toMatchObject({ version: 0, state: {}, tree: null, program: null });
    expect(observe).not.toHaveBeenCalled();
    expect(replacement.getSnapshot().state).toEqual({ s1: 20 });
    expect(b.getSnapshot()).toBe(untouched);
    expect(b.getSnapshot().state).toEqual({ s1: 20 });
  });

  it('cancels in-flight and queued writes without waiting for a disposed engine', async () => {
    const started = deferred<void>();
    const late = deferred<Values>();
    const engine = fakeEngine(async (...args) => {
      if (args[1].s1 === 30) {
        started.resolve(undefined);
        return late.promise;
      }
      return evaluateProgram(...args);
    });
    const controller = new RuntimeController(v1.answerId, engine);
    await controller.apply(v2);
    const active = controller.setState('s1', 30);
    const queued = controller.setState('s1', 35);
    await started.promise;
    controller.dispose();
    const afterDisposal = controller.getSnapshot();

    expect(await active).toEqual({ status: 'ignored' });
    expect(await queued).toEqual({ status: 'ignored' });
    expect(engine.evaluate).toHaveBeenCalledTimes(2);
    late.resolve({});
    expect(controller.getSnapshot()).toBe(afterDisposal);
  });
});

describe('事件计算', () => {
  it('按顺序读取最新状态，原子提交每个动作并以新值试算后续版本', async () => {
    const calculating = deferred<void>();
    const release = deferred<void>();
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (source !== actionSource) return evaluateProgram(source, state, outputs, kinds);
      if (state.$event === 30) {
        calculating.resolve(undefined);
        await release.promise;
      }
      return { s1: state.$event, count: Number(state.count) + 1 };
    });
    const controller = new RuntimeController(v2.answerId, engine);
    expect(await controller.apply(actionProgram)).toEqual({ status: 'committed' });
    const observed: RuntimeSnapshot[] = [];
    controller.subscribe(() => observed.push(controller.getSnapshot()));

    const first = controller.dispatch(change(30), 2);
    await calculating.promise;
    const laterProgram = controller.apply({ ...v4, states: { ...v4.states, count: 0 } });
    const second = controller.dispatch(change(35), 2);
    expect(observed).toHaveLength(0);
    expect(controller.getSnapshot().state).toEqual({ s1: 20, count: 0, unrelated: 0 });
    release.resolve(undefined);

    expect(await Promise.all([first, second, laterProgram])).toEqual(Array(3).fill({ status: 'committed' }));
    expect(observed.map(({ version, eventCount, stateRevision, state, outputs }) => [
      version, eventCount, stateRevision, state.s1, state.count, outputs.fahrenheit,
    ])).toEqual([
      [2, 1, 1, 30, 1, undefined], [2, 2, 2, 35, 2, undefined], [4, 2, 2, 35, 2, 95],
    ]);
    expect(engine.evaluate).toHaveBeenCalledWith(
      actionSource, { s1: 30, count: 1, unrelated: 0, $event: 35 }, ['s1', 'count'],
    );
    expect(controller.getSnapshot().state).not.toHaveProperty('$event');
    expect(await controller.dispatch(change(40), 2)).toEqual({ status: 'ignored' });
  });

  it.each<{ values: Values; phase: string }>([
    { values: { s1: 30 }, phase: 'output' },
    { values: { s1: 30, count: 1, unrelated: 1 }, phase: 'output' },
    { values: { s1: 30, count: 1, $event: 30 }, phase: 'output' },
    { values: { s1: 30, count: Infinity }, phase: 'output' },
    { values: { s1: 30, count: '1' }, phase: 'state' },
    { values: { s1: 101, count: 1 }, phase: 'tree' },
  ])('拒绝 $phase 错误并保留整份已提交界面', async ({ values, phase }) => {
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (source !== actionSource) return evaluateProgram(source, state, outputs, kinds);
      return state.$event === 30 ? values : { s1: state.$event, count: 1 };
    });
    const controller = new RuntimeController(v2.answerId, engine);
    await controller.apply(actionProgram);
    const before = controller.getSnapshot();

    expect(await controller.dispatch(change(30), 2)).toMatchObject({ status: 'rejected', diagnostic: { phase, nodeId: 'n2' } });
    expect(controller.getSnapshot().tree).toBe(before.tree);
    expect(controller.getSnapshot().state).toBe(before.state);
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 0, stateRevision: 0, lastEvent: null });
    expect(await controller.dispatch(change(35), 2)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 35, count: 1 }, eventCount: 1, stateRevision: 1 });
  });

  it('忽略输入校验未通过的动作并在销毁时释放等待中的计算', async () => {
    const calculating = deferred<void>();
    const result = deferred<Values>();
    const engine = fakeEngine(async (source, state, outputs, kinds) => {
      if (source !== actionSource) return evaluateProgram(source, state, outputs, kinds);
      calculating.resolve(undefined);
      return result.promise;
    });
    const controller = new RuntimeController(v2.answerId, engine);
    await controller.apply(actionProgram);
    expect(await controller.dispatch(change(101), 2)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(engine.evaluate).toHaveBeenCalledTimes(1);
    const action = controller.dispatch(change(30), 2);
    await calculating.promise;
    const queued = controller.dispatch(change(35), 2);
    const observer = vi.fn();
    controller.subscribe(observer);
    controller.dispose();
    expect(await action).toEqual({ status: 'ignored' });
    expect(await queued).toEqual({ status: 'ignored' });
    result.resolve({ s1: 30, count: 1 });
    expect(controller.getSnapshot()).toMatchObject({ version: 0, eventCount: 0, tree: null });
    expect(observer).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });
});
