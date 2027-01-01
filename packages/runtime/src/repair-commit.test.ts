import { applyRepairRecords } from '@iui/protocol';
import { expect, it } from 'vitest';
import { makeModelRecord, SourceCompiler } from '../../compiler/src/index';
import { RuntimeController } from './controller';
import type { ExecutionEngine } from './engine';
import { materialize } from './materialize';
import { prepareRender } from './render-program';
import { preservesVisible } from './preserve-visible';
import { createQuickJSEngine } from './quickjs';

const answerId = 'repair-commit';
const protect = { preserveVisible: true };
const js = (source: string) => `@@js\n${source}\n@@end\n`;
const jsx = (source: string) => `@@jsx\n${source}\n@@end\n`;
const markdown = (source: string) => `@@md\n${source}\n@@end\n`;

function build(source: string) {
  const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
  const { snapshot, diagnostic } = compiler.replace(source, true);
  expect(diagnostic).toBeUndefined();
  expect(snapshot).toBeDefined();
  return { compiler, program: snapshot! };
}

function repair(source: string, replacement: string, after = '') {
  const { compiler, program: before } = build(source);
  const [target] = compiler.repairTargets(true);
  const record = makeModelRecord(target, replacement, 'cfg');
  expect(record).toBeDefined();
  const candidate = build(applyRepairRecords(source, [record!]) + after);
  expect(candidate.compiler.hasUnresolvedErrors).toBe(false);
  return { before, after: { ...candidate.program, version: before.version + 1 } };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

it('拒绝激活原有读数写入的局部修复，普通主流仍能更新读数', async () => {
  const { before, after } = repair(js([
    'const [memory, setMemory] = useState(true);',
    'const shared = {count: 0};',
    'const update = record => { shared.count = record.value ? 10 : 20; return 1; };',
  ].join('\n')) + jsx('<Value value={shared.count} />') + js('const output = update({value: missing});') +
    jsx('<Value value={output} />'), 'memory');
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const initial = runtime.getSnapshot();
    expect(initial.tree?.children).toMatchObject([{ props: { value: 0 } }]);
    expect(await runtime.apply(after, undefined, protect)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'tree', path: '$.root' },
    });
    expect(runtime.getSnapshot().tree).toBe(initial.tree);
    expect(runtime.getSnapshot().state).toBe(initial.state);
    expect(runtime.getSnapshot().version).toBe(before.version);

    expect(await runtime.apply(after)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children).toMatchObject([{ props: { value: 10 } }, { props: { value: 1 } }]);
  } finally { runtime.dispose(); }
});

it('用试算期间的新输入重算候选，保留已有控件、派生读数和新增内容', async () => {
  const { before, after } = repair(js('const [rate, setRate] = useState(20);') +
    jsx('<Slider label="温度" value={rate} onChange={setRate} />') +
    js('const config = JSON.stringify({temperature});') + jsx('<CopyButton text={String(config)} label="复制" />') +
    jsx('<Value value={rate + 1} />'), 'rate', markdown('后续内容'));
  const previousOutput = before.targets.find(target => target.prop === 'value' && target.output)?.output;
  const nextOutput = after.targets.find(target => target.prop === 'value' && target.output)?.output;
  expect(previousOutput).toBeDefined();
  expect(nextOutput).toBeDefined();
  expect(nextOutput).not.toBe(previousOutput);

  const engine = await createQuickJSEngine();
  const started = deferred();
  const release = deferred();
  const trials: number[] = [];
  // 引擎收到链接后的完整候选，单独的计算段不会再触发暂停。
  const candidateSource = prepareRender(after).linked!.source;
  const gated: ExecutionEngine = {
    async evaluate(source, state, outputs, collections) {
      if (source === candidateSource && typeof state.rate === 'number') {
        trials.push(state.rate);
        if (state.rate === 20) {
          started.resolve();
          await release.promise;
        }
      }
      return engine.evaluate(source, state, outputs, collections);
    },
    dispose: () => engine.dispose(),
  };
  const runtime = new RuntimeController(answerId, gated);
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const candidate = runtime.apply(after, undefined, protect);
    await started.promise;
    const { nodeId, eventId } = before.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 35 }, before.version)).toEqual({ status: 'committed' });
    release.resolve();

    expect(await candidate).toEqual({ status: 'committed' });
    expect(trials).toEqual([20, 35]);
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { id: nodeId, props: { value: 35, onChange: eventId } },
      { type: 'CopyButton', props: { text: '{"temperature":35}' } },
      { type: 'Value', props: { value: 36 } },
      { type: 'Markdown', props: { content: '后续内容' } },
    ]);
  } finally { release.resolve(); runtime.dispose(); }
});

it('允许追加正文并保留动态控件的实际交互', async () => {
  const setup = js('const [enabled, setEnabled] = useState(true);');
  const controls = jsx('<Box>{[1].map(id => <Checkbox key={id} label="动态选项" checked={enabled} onChange={value => setEnabled(value)} />)}</Box>');
  const before = build(setup + controls + markdown('已有')).program;
  const after = build(setup + js('const extra = 3;') + controls + markdown('已有及后文') + jsx('<Value value={extra} />')).program;
  expect(after.views?.[0].source).not.toBe(before.views?.[0].source);
  const engine = await createQuickJSEngine();
  const runtime = new RuntimeController(answerId, engine);
  try {
    const initial = await materialize(engine, before, before.states, new Map(), () => 'dynamic_1', false);
    const renumbered = await materialize(engine, after, before.states, new Map(), () => 'dynamic_2', false);
    if (!initial.ok || !renumbered.ok) throw new Error('动态控件试算失败');
    expect(preservesVisible(
      { program: before, tree: initial.tree, dynamicBindings: initial.bindings },
      { program: after, tree: renumbered.tree, dynamicBindings: renumbered.bindings },
    )).toBe(true);

    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    const oldControl = runtime.getSnapshot().tree?.children?.[0].children?.[0];
    if (oldControl?.type !== 'Checkbox') throw new Error('缺少已发布的动态控件');
    expect(await runtime.apply({ ...after, version: 2 }, undefined, protect)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[0].children?.[0]).toBe(oldControl);
    expect(await runtime.dispatch({ type: 'check', nodeId: oldControl.id, eventId: oldControl.props.onChange, value: false }, 2))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state.enabled).toBe(false);
  } finally { runtime.dispose(); }
});

it('拒绝移除已有状态或把同值控件重新绑定到另一状态', async () => {
  const first = 'const [first, setFirst] = useState(true);';
  const second = 'const [second, setSecond] = useState(true);';
  const oldControl = jsx('<Checkbox label="选项" checked={first} onChange={setFirst} />');
  const before = build(js(first + second) + oldControl).program;
  const missingState = build(js(first) + oldControl).program;
  const newBinding = build(js(first + second) + jsx('<Checkbox label="选项" checked={second} onChange={setSecond} />')).program;
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(before)).toEqual({ status: 'committed' });
    for (const [program, phase] of [[missingState, 'state'], [newBinding, 'tree']] as const) {
      expect(await runtime.apply({ ...program, version: 2 }, undefined, protect)).toMatchObject({ status: 'rejected', diagnostic: { phase } });
      expect(runtime.getSnapshot().program?.bindings).toEqual(before.bindings);
      expect(runtime.getSnapshot().state).toEqual({ first: true, second: true });
    }
  } finally { runtime.dispose(); }
});
