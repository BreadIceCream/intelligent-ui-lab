import { expect, it } from 'vitest';
import { modelProtocols, validateProgram, type ModelProtocol, type ProgramSnapshot } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

function source(protocol: ModelProtocol, js: string, jsx: string) {
  switch (protocol) {
    case 'legacy': return ['```js live', js, '```', jsx, ''].join('\n');
    case 'cfg': return ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
    case 'json': return JSON.stringify({ blocks: [{ js }, { jsx }] });
  }
}

const helpers = `
const [rows, setRows] = useState([{ id: "a", name: "甲" }, { id: "b", name: "乙" }]);
const [enabled, setEnabled] = useState(true);
const renderRow = ({ id, name }) => <Row key={id}>
  <Text content={name} />
  <Button label="删除" onClick={() => setRows(current => current.filter(row => row.id !== id))} />
</Row>;
function renderToggle() {
  return <Checkbox label="展开" checked={enabled} onChange={setEnabled} />;
}
const renderList = () => enabled && rows.map(renderRow);
const entries = renderList();
`;

it.each(['legacy', 'cfg', 'json'] as const)('编译 %s 的 JSX 辅助函数并维持键、闭包和事件授权', async protocol => {
  const original = source(protocol, helpers, '<Box>{renderToggle()}{entries}</Box>');
  const program = compileSource(original, 'script-view', protocol);
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    const rows = [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }];
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const children = () => runtime.getSnapshot().tree!.children![0].children!;
    const priorIds = children().slice(1).map(row => row.id);
    expect(await runtime.setState('rows', rows)).toEqual({ status: 'committed' });
    const [toggle, ...list] = children();
    expect(list.map(row => row.id)).toEqual([...priorIds].reverse());
    expect(toggle).toMatchObject({ type: 'Checkbox', props: { label: '展开', checked: true } });
    expect(list).toMatchObject([
      { type: 'Row', children: [
        { type: 'Text', props: { content: '乙' } },
        { type: 'Button', props: { label: '删除' } },
      ] },
      { type: 'Row', children: [
        { type: 'Text', props: { content: '甲' } },
        { type: 'Button', props: { label: '删除' } },
      ] },
    ]);
    const remove = list[1].children![1];
    if (remove.type !== 'Button' || toggle.type !== 'Checkbox') throw new Error('缺少动态控件');
    expect(await runtime.dispatch({ type: 'click', nodeId: remove.id, eventId: remove.props.onClick }, 1))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ rows: [{ id: 'b', name: '乙' }], enabled: true });
    expect(children().slice(1).map(row => row.id)).toEqual([list[0].id]);
    expect(await runtime.dispatch({ type: 'check', nodeId: toggle.id, eventId: toggle.props.onChange, value: false }, 1))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot()).toMatchObject({ eventCount: 2, state: { rows: [{ id: 'b', name: '乙' }], enabled: false } });
    expect(children()).toMatchObject([{ id: toggle.id, type: 'Checkbox', props: { checked: false } }]);
  } finally {
    runtime.dispose();
  }
});

it.each(modelProtocols)('%s 独立快照返回完整组件树，静态输出和动态区域共享一次初始化', async protocol => {
  const script = [
    'const [open, setOpen] = useState(true);',
    'let sequence = 0;',
    'function next() { return ++sequence; }',
    'const first = next();',
    'function row(name) { return <Text key={name} content={name + ":" + next()} />; }',
  ].join('\n');
  const jsx = '<Box><Text content="固定说明" /><Value value={first} />' +
    '{open && <Value value={next()} />}{["甲", "乙"].map(row)}</Box>';
  const raw = source(protocol, script, jsx);
  const compiled = compileSource(raw, 'whole-answer', protocol);
  const restored = validateProgram(JSON.parse(JSON.stringify(compiled)));
  if (!restored.ok) throw new Error(restored.error.path);
  const program = restored.program;
  expect(program.schemaVersion).toBe(2);
  expect(Object.keys(program).sort()).toEqual([
    'answerId', 'bindings', 'collections', 'outputs', 'regions', 'schemaVersion', 'sites', 'source', 'states', 'version',
  ]);
  expect(program.source.match(/let sequence\s*=\s*0;/gu)).toHaveLength(1);

  const engine = await createQuickJSEngine();
  try {
    const render = (state: ProgramSnapshot['states']) => engine.evaluate(
      program.source, state, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' },
    );
    await expect(render(program.states)).resolves.toMatchObject({ first: 1, $ui: { type: 'Box', children: [
      { type: 'Box', children: [
        { type: 'Text', props: { content: '固定说明' } }, { type: 'Value', props: { value: 1 } },
        { type: 'Value', props: { value: 2 } }, { type: 'Text', props: { content: '甲:3' } },
        { type: 'Text', props: { content: '乙:4' } },
      ] },
    ] } });
    await expect(render({ open: false })).resolves.toMatchObject({ first: 1, $ui: { type: 'Box', children: [
      { type: 'Box', children: [
        { type: 'Text', props: { content: '固定说明' } }, { type: 'Value', props: { value: 1 } },
        { type: 'Text', props: { content: '甲:2' } }, { type: 'Text', props: { content: '乙:3' } },
      ] },
    ] } });
  } finally {
    engine.dispose();
  }
});

it('继续流式追加时保留动态节点的实际身份与词法遮蔽', async () => {
  const existing = 'const renderRow = () => <Text key="outer" content="外层" />;';
  const jsx = '<Box>{[<Text key="inline" content="内联" />, renderRow()]}{[1].map(renderRow => <Text key={renderRow} content={String(renderRow)} />)}</Box>';
  const compiler = new SourceCompiler('script-view-stream', { protocol: 'cfg' });
  const initial = compiler.append(source('cfg', existing, jsx));
  expect(initial.diagnostic).toBeUndefined();
  const runtime = new RuntimeController('script-view-stream', await createQuickJSEngine());
  try {
    expect(await runtime.apply(initial.snapshot!)).toEqual({ status: 'committed' });
    const visible = runtime.getSnapshot().tree!.children![0].children!;
    expect(visible).toMatchObject([
      { type: 'Text', props: { content: '内联' } },
      { type: 'Text', props: { content: '外层' } },
      { type: 'Text', props: { content: '1' } },
    ]);
    const appended = compiler.append('@@js\nconst renderLater = () => <Divider />;\n@@end\n@@jsx\n<Box>{renderLater()}</Box>\n@@end\n');
    expect(appended.diagnostic).toBeUndefined();
    expect(await runtime.apply(appended.snapshot!)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree!.children![0].children).toBe(visible);
    expect(runtime.getSnapshot().tree!.children![1].children).toMatchObject([{ type: 'Divider' }]);
  } finally { runtime.dispose(); }
});

it.each([
  ['const render = () => <Unknown />;', '<Box>{render()}</Box>', /未知组件/u],
  ['const render = () => <Image asset={filename} />;', '<Box>{render()}</Box>', /不允许动态绑定/u],
  ['const render = () => <Text content={fetch("example.invalid")} />;', '<Box>{render()}</Box>', /已声明/u],
  ['const render = () => <Button label="按钮" onClick={() => {}} />;', '<Box>{render()}</Box>', /必须声明至少一个写入状态/u],
])('拒绝脚本视图绕过权限或数据边界 %#', (script, jsx, message) => {
  expect(() => compileSource(source('cfg', script, jsx), 'unsafe-script-view', 'cfg')).toThrow(message);
});

it('可先保存 JSX 节点和函数返回的节点，再在容器中渲染', async () => {
  const program = compileSource(source('cfg',
    'const view = <Text content="直接保存" />; const render = () => <Text content="保存调用结果" />; const copy = render();',
    '<Box>{view}{copy}</Box>'), 'stored-view', 'cfg');
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree!.children![0].children).toMatchObject([
      { type: 'Text', props: { content: '直接保存' } }, { type: 'Text', props: { content: '保存调用结果' } },
    ]);
  } finally { runtime.dispose(); }
});

it.each([
  {
    script: 'const [count, setCount] = useState(0); const render = () => { setCount(1); return <Text content="文本" />; };',
    jsx: '<Box>{render()}</Box>', phase: 'evaluation',
  },
  {
    script: 'const render = () => <Text content="文本" />;',
    jsx: '<Text content={render()} />', phase: 'output',
  },
  {
    script: 'const render = () => <Text content="文本" />; function useView() { return <Text>{render()}</Text>; }',
    jsx: '<Box>{useView()}</Box>', phase: 'evaluation',
  },
])('按执行结果拒绝渲染中的写入或错误的 JSX 数据 $phase', async ({ script, jsx, phase }) => {
  const program = compileSource(source('cfg', script, jsx), 'unsafe-script-view', 'cfg');
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'rejected', diagnostic: { phase } });
    expect(runtime.getSnapshot()).toMatchObject({ tree: null, state: {}, eventCount: 0, version: 0 });
  } finally { runtime.dispose(); }
});
