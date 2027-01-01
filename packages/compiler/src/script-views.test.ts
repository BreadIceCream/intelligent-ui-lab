import { expect, it } from 'vitest';
import { modelProtocols, validateProgram, type ModelProtocol, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, inspectPlan, SourceCompiler } from './index';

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
`;

it.each(['legacy', 'cfg', 'json'] as const)('编译 %s 的 JSX 辅助函数并维持键、闭包和事件授权', async protocol => {
  const original = source(protocol, helpers, '<Box>{renderToggle()}{renderList()}</Box>');
  const program = compileSource(original, 'script-view', protocol);
  const engine = await createQuickJSEngine();
  try {
    const rows = [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }];
    const state = { ...program.states, rows };
    const result = await engine.evaluate(program.source, state, ['$ui'], { $ui: 'ui' });
    const [toggle, ...list] = (result.$ui as UINode).children![0].children!;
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
    const remove = list[1].children![1].id;
    await expect(engine.evaluate(program.source, { ...state, $target: remove }, ['rows'], { rows: 'data' }))
      .resolves.toEqual({ rows: [{ id: 'b', name: '乙' }] });
    await expect(engine.evaluate(program.source, { ...state, $target: toggle.id, $event: false }, ['enabled']))
      .resolves.toEqual({ enabled: false });
    await expect(engine.evaluate(program.source, { ...state, enabled: false }, ['$ui'], { $ui: 'ui' }))
      .resolves.toMatchObject({ $ui: { type: 'Box', children: [{ type: 'Box', children: [
        { id: toggle.id, type: 'Checkbox', props: { checked: false } },
      ] }] } });
  } finally {
    engine.dispose();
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

it('保留已有动态槽的内联站点和词法遮蔽', () => {
  const existing = 'const renderRow = () => <Text key="outer" content="外层" />;';
  const jsx = '<Box>{[<Text key="inline" content="内联" />, renderRow()]}{[1].map(renderRow => <Text key={renderRow} content={String(renderRow)} />)}</Box>';
  const compiler = new SourceCompiler('script-view-stream', { protocol: 'cfg' });
  const initial = compiler.append(source('cfg', existing, jsx));
  expect(initial.diagnostic).toBeUndefined();
  const first = initial.snapshot;
  expect(inspectPlan(first!).views?.map(view => view.templates)).toEqual([
    [
      { type: 'Text', props: { content: '内联' }, dynamic: [] },
      { type: 'Text', props: { content: '外层' }, dynamic: [] },
    ],
    [{ type: 'Text', props: {}, dynamic: ['content'] }],
  ]);
  const appended = compiler.append('@@js\nconst renderLater = () => <Divider />;\n@@end\n').snapshot;
  expect(inspectPlan(appended!).views?.[0].templates.slice(0, 2)).toEqual(inspectPlan(first!).views?.[0].templates);
});

it.each([
  ['const view = <Text />;', '<Box />', /视图函数体/u],
  ['const render = () => <Unknown />;', '<Box>{render()}</Box>', /未知组件/u],
  ['const render = () => <Image asset={filename} />;', '<Box>{render()}</Box>', /不允许动态绑定/u],
  ['const render = () => <Text content={fetch("example.invalid")} />;', '<Box>{render()}</Box>', /已声明/u],
  ['const [count, setCount] = useState(0); const render = () => { setCount(1); return <Text />; };',
    '<Box>{render()}</Box>', /setter/u],
  ['const render = () => <Button label="按钮" onClick={() => {}} />;', '<Box>{render()}</Box>', /必须调用/u],
  ['const render = () => <Text />; const copy = render();', '<Box />', /只能在容器/u],
  ['const render = () => <Text />;', '<Text content={render()} />', /只能在容器/u],
  ['const render = () => <Text />; function useView() { return <Text>{render()}</Text>; }',
    '<Box>{useView()}</Box>', /只能在容器/u],
])('拒绝脚本视图绕过权限或数据边界 %#', (script, jsx, message) => {
  expect(() => compileSource(source('cfg', script, jsx), 'unsafe-script-view', 'cfg')).toThrow(message);
});
