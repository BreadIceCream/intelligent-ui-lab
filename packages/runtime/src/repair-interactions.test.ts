import { expect, it } from 'vitest';
import { componentMetadata, type ProgramSnapshot, type StateValue, type UIEvent, type UINode } from '@iui/protocol';
import { RuntimeController } from './controller';
import type { ExecutionEngine } from './engine';
import { createQuickJSEngine } from './quickjs';

const answerId = 'repair-interactions';
const protect = { preserveVisible: true };
const nodeId = 'ru101_0';
const initialLead = '原始负责人';
type Action = NonNullable<ProgramSnapshot['bindings'][number]['action']>;

const before = {
  schemaVersion: 1, answerId, version: 1, states: { previous: '已有值' }, source: 'return {};', outputs: [],
  root: { id: 'root', type: 'Box', props: {}, children: [
    { id: 'previous', type: 'Input', props: { label: '已有', value: '已有值', onChange: 'e1', disabled: false } },
  ] },
  targets: [{ nodeId: 'previous', prop: 'value', state: 'previous' }],
  bindings: [{ nodeId: 'previous', eventId: 'e1', state: 'previous' }],
} satisfies ProgramSnapshot;

function proposal(action?: Action, lead = initialLead): ProgramSnapshot {
  return {
    ...before, version: 2, states: { ...before.states, lead },
    root: { ...before.root, children: [...before.root.children,
      { id: nodeId, type: 'Input', props: { label: '负责人', value: lead, onChange: 'e2', disabled: false } },
    ] },
    targets: [...before.targets, { nodeId, prop: 'value', state: 'lead' }],
    bindings: [...before.bindings, { nodeId, eventId: 'e2', state: 'lead', ...(action && { action }) }],
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

const oldEvent: UIEvent = { type: 'input', nodeId: 'previous', eventId: 'e1', value: '用户输入' };

it.each([
  ['数字文本', '/^[0-9]*$/.test(state.$event)', ['43'], '43'],
  ['忽略首个合法输入', '/^[0-9]*$/.test(state.$event) && Number(state.$event) < 42', ['43', '41'], '41'],
])('允许有条件接受输入的修复控件（%s）', async (_label, accepts, expected, actualValue) => {
  const action = { source: `return { lead: ${accepts} ? state.$event : state.lead };`, writes: ['lead'] };
  const after = proposal(action, '42');
  const engine = await createQuickJSEngine();
  const inputs: unknown[] = [];
  const inputsObserved: UIEvent[] = [];
  const runtime = new RuntimeController(answerId, {
    evaluate(source, state, outputs, collections) {
      if (source === action.source) inputs.push(state.$event);
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose: () => engine.dispose(),
  }, { onInteraction: event => { inputsObserved.push(event); } });
  try {
    expect(await runtime.apply(after, undefined, protect)).toEqual({ status: 'committed' });
    expect(inputs).toEqual(expected);
    expect(inputsObserved).toEqual([]);
    expect(runtime.getSnapshot()).toMatchObject({ state: { lead: '42' }, stateRevision: 0, eventCount: 0 });
    const actual: UIEvent = { type: 'input', nodeId, eventId: 'e2', value: actualValue };
    expect(await runtime.dispatch(actual, 2)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot()).toMatchObject({ state: { lead: actualValue }, eventCount: 1 });
    expect(inputsObserved).toEqual([actual]);
  } finally { runtime.dispose(); }
});

const controlProps = { label: '修复控件', onChange: 'e2', disabled: false };
const sampleControls: Array<{ node: UINode; initial: StateValue; different: StateValue; ignored?: string }> = [
  { node: { id: nodeId, type: 'Checkbox', props: { ...controlProps, checked: true } }, initial: true, different: false },
  { node: { id: nodeId, type: 'Select', props: { ...controlProps, value: '甲', options: ['甲', '乙'] } }, initial: '甲', different: '乙' },
  { node: { id: nodeId, type: 'Select', props: { ...controlProps, value: '甲', options: ['甲', '乙', '丙'] } },
    initial: '甲', ignored: '乙', different: '丙' },
  { node: { id: nodeId, type: 'DatePicker', props: { ...controlProps, value: '2000-02-29', min: '2000-02-28', max: '2000-02-29' } },
    initial: '2000-02-29', different: '2000-02-28' },
  { node: { id: nodeId, type: 'RangeSlider', props: { ...controlProps, value: [0.25, 0.75], min: 0, max: 1, step: 0.25 } },
    initial: [0.25, 0.75], different: [0, 0.75] },
  { node: { id: nodeId, type: 'MultiSelect', props: { ...controlProps, value: ['甲', '乙'], options: ['甲', '乙'] } },
    initial: ['甲', '乙'], different: ['乙'] },
  { node: { id: nodeId, type: 'NumberInput', props: { ...controlProps, value: 0.5, min: -0.5, max: 0.5, step: 0.25 } },
    initial: 0.5, different: 0.25 },
];

it.each(sampleControls)('为 $node.type 发送由控件契约允许的不同值并保留初值', async ({ node, initial, different, ignored }) => {
  const source = ignored === undefined ? 'return { lead: state.$event };'
    : `return { lead: state.$event === ${JSON.stringify(ignored)} ? state.lead : state.$event };`;
  const action = { source, writes: ['lead'] };
  const candidate = proposal(action);
  const control = componentMetadata[node.type].control;
  if (control?.event !== 'onChange') throw Error('测试控件缺少编辑事件');
  const after: ProgramSnapshot = {
    ...candidate, states: { ...candidate.states, lead: initial },
    root: { ...before.root, children: [...before.root.children, node] },
    targets: [...before.targets, { nodeId, prop: control.prop, state: 'lead' }],
  };
  const engine = await createQuickJSEngine();
  const inputs: unknown[] = [];
  const runtime = new RuntimeController(answerId, {
    evaluate(source, state, outputs, collections) {
      if (source === action.source) inputs.push(state.$event);
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose: () => engine.dispose(),
  });
  try {
    expect(await runtime.apply(after, undefined, protect)).toEqual({ status: 'committed' });
    expect(inputs).toEqual(ignored === undefined ? [different] : [ignored, different]);
    expect(runtime.getSnapshot()).toMatchObject({ state: { lead: initial }, stateRevision: 0, eventCount: 0 });
  } finally { runtime.dispose(); }
});

it.each([
  ['回调不写入', { source: 'return { lead: state.lead };', writes: ['lead'] }, 'event', 3],
  ['仅改变无关状态', { source: 'return { lead: state.lead, previous: state.$event };', writes: ['lead', 'previous'] }, 'event', 1],
  ['写入不兼容类型', { source: 'return { lead: 42 };', writes: ['lead'] }, 'state', 1],
  ['回调求值失败', { source: 'throw Error();', writes: ['lead'] }, 'evaluation', 1],
])('拒绝%s的修复控件并保留真实交互记录', async (_label, action, phase, attempts) => {
  const seen: UIEvent[] = [];
  const engine = await createQuickJSEngine();
  let count = 0;
  const runtime = new RuntimeController(answerId, {
    evaluate(source, state, outputs, collections) {
      if (source === action.source) count++;
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose: () => engine.dispose(),
  }, { onInteraction: event => { seen.push(event); } });
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    expect(await runtime.dispatch(oldEvent, 1)).toEqual({ status: 'committed' });
    const initial = runtime.getSnapshot();

    expect(await runtime.apply(proposal(action), undefined, protect)).toMatchObject({
      status: 'rejected', diagnostic: { phase, nodeId },
    });
    expect(runtime.getSnapshot()).toMatchObject({
      version: initial.version, stateRevision: initial.stateRevision, eventCount: 1, lastEvent: oldEvent,
    });
    expect(runtime.getSnapshot().tree).toBe(initial.tree);
    expect(runtime.getSnapshot().state).toBe(initial.state);
    expect(seen).toEqual([oldEvent]);
    expect(count).toBe(attempts);
  } finally { runtime.dispose(); }
});

it('拒绝试算写入后求值失败的候选', async () => {
  const after = { ...proposal(), source: `if (state.lead !== ${JSON.stringify(initialLead)}) throw Error(); return {};` };
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const original = runtime.getSnapshot();
    expect(await runtime.apply(after, undefined, protect)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'evaluation', nodeId },
    });
    expect(runtime.getSnapshot().state).toBe(original.state);
    expect(runtime.getSnapshot().tree).toBe(original.tree);
    expect(runtime.getSnapshot()).toMatchObject({ version: 1, stateRevision: 0, eventCount: 0, lastEvent: null });
  } finally { runtime.dispose(); }
});

it('拒绝动态修复控件写入状态但仍显示常量，诊断只引用视图模板', async () => {
  const parentId = 'ru103_0';
  const viewId = `${parentId}_v0`;
  const after: ProgramSnapshot = {
    ...before, version: 2, states: { ...before.states, lead: initialLead },
    root: { ...before.root, children: [...before.root.children, { id: parentId, type: 'Box', props: {}, children: [] }] },
    views: [{
      id: viewId, parentId, index: 0,
      source: 'return state.$target ? { lead: state.$event } : { view: [{ site: 0, key: "私密数据", props: {}, children: [] }] };',
      templates: [{ type: 'Input', props: { label: '负责人', value: initialLead }, dynamic: [], writes: ['lead'] }],
    }],
  };
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    expect(await runtime.apply(after, undefined, protect)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'event', nodeId: viewId },
    });
    expect(runtime.getSnapshot()).toMatchObject({ version: 1, state: before.states, eventCount: 0 });
    expect(await runtime.apply(after)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[1]?.children?.[0]?.props).toMatchObject({ onChange: 'dynamic_1' });
  } finally { runtime.dispose(); }
});

it('临时输入展示出的动态控件不会消耗实际事件标识', async () => {
  const after: ProgramSnapshot = {
    ...before, version: 2, states: { ...before.states, opened: false },
    root: { ...before.root, children: [...before.root.children,
      { id: nodeId, type: 'Checkbox', props: { ...controlProps, checked: false } },
      { id: 'details', type: 'Show', props: { when: false }, children: [
        { id: 'additional', type: 'Box', props: {}, children: [] },
      ] },
    ] },
    targets: [...before.targets, { nodeId, prop: 'checked', state: 'opened' }, { nodeId: 'details', prop: 'when', state: 'opened' }],
    bindings: [...before.bindings, { nodeId, eventId: 'e2', state: 'opened' }],
    views: [{
      id: 'additional_v0', parentId: 'additional', index: 0,
      source: 'return { view: [{ site: 0, props: { value: state.previous }, children: [] }] };',
      templates: [{ type: 'Input', props: { label: '详情' }, dynamic: ['value'], writes: ['previous'] }],
    }],
  };
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(after, undefined, protect)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[2]?.children).toEqual([]);
    expect(await runtime.dispatch({ type: 'check', nodeId, eventId: 'e2', value: true }, 2)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[2]?.children?.[0]?.children?.[0]?.props).toMatchObject({ onChange: 'dynamic_1' });
    expect(runtime.getSnapshot().eventCount).toBe(1);
  } finally { runtime.dispose(); }
});

it('重新试算期间保留用户新输入，真实操作可以更新修复控件和联动状态', async () => {
  const after = proposal({ source: 'return { lead: state.$event.toUpperCase(), previous: state.$event };', writes: ['lead', 'previous'] });
  const started = deferred();
  const release = deferred();
  const engine = await createQuickJSEngine();
  const baselines: unknown[] = [];
  const gated: ExecutionEngine = {
    async evaluate(source, state, outputs, collections) {
      if (Object.hasOwn(state, '$event')) {
        baselines.push(state.previous);
        if (baselines.length === 1) {
          started.resolve();
          await release.promise;
        }
      }
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose: () => engine.dispose(),
  };
  const seen: UIEvent[] = [];
  const runtime = new RuntimeController(answerId, gated, { onInteraction: event => { seen.push(event); } });
  const published: unknown[] = [];
  runtime.subscribe(() => published.push(runtime.getSnapshot().state));
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const candidate = runtime.apply(after, undefined, protect);
    await started.promise;
    expect(await runtime.dispatch(oldEvent, 1)).toEqual({ status: 'committed' });
    const updatedExisting = runtime.getSnapshot().tree?.children?.[0];
    release.resolve();

    expect(await candidate).toEqual({ status: 'committed' });
    expect(baselines).toEqual(['已有值', '用户输入']);
    expect(runtime.getSnapshot()).toMatchObject({ version: 2, stateRevision: 1, eventCount: 1, lastEvent: oldEvent });
    expect(runtime.getSnapshot().tree?.children?.[0]).toBe(updatedExisting);
    expect(runtime.getSnapshot().tree?.children?.[1]).toMatchObject({ id: nodeId, props: { value: initialLead } });
    expect(published).toEqual([{ previous: '已有值' }, { previous: '用户输入' }, { previous: '用户输入', lead: initialLead }]);
    expect(seen).toEqual([oldEvent]);

    const actual: UIEvent = { type: 'input', nodeId, eventId: 'e2', value: 'new' };
    expect(await runtime.dispatch(actual, 2)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ previous: 'new', lead: 'NEW' });
    expect(runtime.getSnapshot().tree?.children?.[1]?.props).toMatchObject({ value: 'NEW' });
    expect(seen).toEqual([oldEvent, actual]);
  } finally { release.resolve(); runtime.dispose(); }
});

it('在试算等待中取消候选，不会启动后续求值或发布状态', async () => {
  const after = proposal({ source: 'return { lead: state.$event };', writes: ['lead'] });
  const engine = await createQuickJSEngine();
  const started = deferred();
  const release = deferred();
  const returned = deferred();
  let evaluations = 0;
  const runtime = new RuntimeController(answerId, {
    async evaluate(source, state, outputs, collections) {
      evaluations++;
      if (!Object.hasOwn(state, '$event')) return engine.evaluate(source, state, outputs, collections);
      started.resolve();
      await release.promise;
      try { return await engine.evaluate(source, state, outputs, collections); }
      finally { returned.resolve(); }
    },
    dispose: () => engine.dispose(),
  });
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const original = runtime.getSnapshot();
    const abort = new AbortController();
    const candidate = runtime.apply(after, abort.signal, protect);
    await started.promise;
    abort.abort();

    expect(await candidate).toEqual({ status: 'ignored' });
    release.resolve();
    await returned.promise;
    expect(evaluations).toBe(3);
    expect(runtime.getSnapshot()).toBe(original);
  } finally { release.resolve(); runtime.dispose(); }
});

it('普通提交、已通过的修复控件和无替代值的控件只运行常规求值', async () => {
  const action = { source: 'return { lead: state.$event };', writes: ['lead'] };
  const after = proposal(action);
  const select: UINode = { id: nodeId, type: 'Select', props: {
    label: '唯一选项', value: initialLead, options: [initialLead], onChange: 'e2', disabled: false,
  } };
  const selectCandidate: ProgramSnapshot = { ...after, root: { ...before.root, children: [...before.root.children, select] } };
  const engine = await createQuickJSEngine();
  let evaluations = 0;
  const counted: ExecutionEngine = {
    evaluate(source, state, outputs, collections) {
      evaluations++;
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose() {},
  };
  const runtime = new RuntimeController(answerId, counted);
  const ordinary = new RuntimeController(answerId, counted);
  const singleChoice = new RuntimeController(answerId, counted);
  async function apply(controller: RuntimeController, program: ProgramSnapshot, additional: number, protectedApply = false) {
    const start = evaluations;
    expect(await controller.apply(program, undefined, protectedApply ? protect : undefined)).toEqual({ status: 'committed' });
    expect(evaluations - start).toBe(additional);
  }
  try {
    await apply(runtime, before, 1);
    await apply(runtime, after, 3, true);
    await apply(runtime, { ...after, version: 3 }, 1, true);
    await apply(ordinary, after, 1);
    await apply(singleChoice, selectCandidate, 1, true);
  } finally { runtime.dispose(); ordinary.dispose(); singleChoice.dispose(); engine.dispose(); }
});

it('超过试算控件额度的候选会整体拒绝', async () => {
  const entries = Array.from({ length: 9 }, (_, index) => ({ nodeId: `ru101_${index}`, eventId: `extra_${index}`, state: `extra_${index}` }));
  const after: ProgramSnapshot = {
    ...before, version: 2, states: { ...before.states, ...Object.fromEntries(entries.map(entry => [entry.state, false])) },
    root: { ...before.root, children: [...before.root.children, ...entries.map(({ nodeId, eventId }): UINode => ({
      type: 'Checkbox', id: nodeId, props: { ...controlProps, checked: false, onChange: eventId },
    }))] },
    targets: [...before.targets, ...entries.map(entry => ({ nodeId: entry.nodeId, prop: 'checked', state: entry.state }))],
    bindings: [...before.bindings, ...entries],
  };
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const initial = runtime.getSnapshot();
    expect(await runtime.apply(after, undefined, protect)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
    expect(runtime.getSnapshot().tree).toBe(initial.tree);
    expect(runtime.getSnapshot().state).toBe(initial.state);
  } finally { runtime.dispose(); }
});
