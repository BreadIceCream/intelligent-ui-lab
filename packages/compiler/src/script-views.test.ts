import { expect, it } from 'vitest';
import type { ModelProtocol } from '@iui/protocol';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

function source(protocol: ModelProtocol, js: string, jsx: string) {
  switch (protocol) {
    case 'legacy': return ['```js live', js, '```', '', jsx, ''].join('\n');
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
  const [toggle, list] = program.views!;
  const engine = await createQuickJSEngine();
  try {
    const rows = [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }];
    const state = { ...program.states, rows };
    const result = await engine.evaluate(list.source, state, ['view'], { view: 'data' });
    expect(result.view).toEqual([
      { site: 0, key: 'b', props: {}, children: [
        { site: 1, props: { content: '乙' }, children: [] },
        { site: 2, props: {}, children: [] },
      ] },
      { site: 0, key: 'a', props: {}, children: [
        { site: 1, props: { content: '甲' }, children: [] },
        { site: 2, props: {}, children: [] },
      ] },
    ]);
    await expect(engine.evaluate(list.source, { ...state, $target: '[[0,"a"],[2,null]]' }, ['rows'], { rows: 'data' }))
      .resolves.toEqual({ rows: [{ id: 'b', name: '乙' }] });
    await expect(engine.evaluate(toggle.source, { ...state, $target: '[[3,null]]', $event: false }, ['enabled']))
      .resolves.toEqual({ enabled: false });
    await expect(engine.evaluate(list.source, { ...state, enabled: false }, ['view'], { view: 'data' }))
      .resolves.toEqual({ view: [] });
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
  expect(first?.views?.map(view => view.templates)).toEqual([
    [
      { type: 'Text', props: { content: '内联' }, dynamic: [] },
      { type: 'Text', props: { content: '外层' }, dynamic: [] },
    ],
    [{ type: 'Text', props: {}, dynamic: ['content'] }],
  ]);
  const appended = compiler.append('@@js\nconst renderLater = () => <Divider />;\n@@end\n').snapshot;
  expect(appended?.views?.[0].templates.slice(0, 2)).toEqual(first?.views?.[0].templates);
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
