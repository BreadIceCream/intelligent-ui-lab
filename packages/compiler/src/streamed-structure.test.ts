import { modelProtocols, type ModelProtocol, type UINode } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { maxTemplateNodes } from './identity';
import { compileSource, SourceCompiler, inspectPlan } from './index';

const answerId = 'streamed-structure';
const script = 'const [qty, setQty] = useState(20); const [tab, setTab] = useState("A"); const choices = ["A", "B"];';
const slider = '<Slider label="数量" value={qty} onChange={setQty} />';
const startTabs = (label: string, options = '["A", "B"]') => `<Tabs label="${label}" value={tab} onChange={setTab} options={${options}}>`;
const panel = '<Text content="第二个面板" />';
const liveFence = (code: string) => '```js live\n' + code + '\n```\n';

function phases(protocol: ModelProtocol, view: string, late: string) {
  switch (protocol) {
    case 'legacy': return [liveFence(script) + view + '\n', liveFence(late)] as const;
    case 'cfg': return [`@@js\n${script}\n@@end\n@@jsx\n${view}\n@@end\n`, `@@js\n${late}\n@@end\n`] as const;
    case 'json': return [`{"blocks":[${JSON.stringify({ js: script })},${JSON.stringify({ jsx: view })}`,
      `,${JSON.stringify({ js: late })}]}`] as const;
  }
}

function find<T extends UINode['type']>(node: UINode | null, type: T): Extract<UINode, { type: T }> | undefined {
  if (node?.type === type) return node as Extract<UINode, { type: T }>;
  for (const child of node?.children ?? []) {
    const match = find(child, type);
    if (match) return match;
  }
}

it.each(['["A", "B"]', 'choices'] as const)('Legacy 等待真正闭合的页签和完整子项，已有滑块可用（选项 %s）', async options => {
  const compiler = new SourceCompiler(answerId, { protocol: 'legacy', recover: true });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    const initial = compiler.append(liveFence(script) + `<Box>\n${slider}\n`).snapshot!;
    expect(await runtime.apply(initial)).toEqual({ status: 'committed' });
    const control = find(runtime.getSnapshot().tree, 'Slider')!;

    for (const part of [startTabs('分析', options), '\n<Value value={qty * 5} />\n', panel]) {
      expect(compiler.append(part)).toEqual({});
      expect(compiler.hasUnresolvedErrors).toBe(false);
      expect(compiler.repairTargets(false)).toEqual([]);
    }
    expect(await runtime.dispatch({ type: 'change', nodeId: control.id, eventId: control.props.onChange, value: 30 }, initial.version))
      .toEqual({ status: 'committed' });
    const ready = compiler.append('\n</Tabs>\n').snapshot!;
    expect(await runtime.apply(ready)).toEqual({ status: 'committed' });
    const tab = find(runtime.getSnapshot().tree, 'Tabs')!;
    expect(tab.children).toHaveLength(2);
    expect(find(runtime.getSnapshot().tree, 'Value')?.props.value).toBe(150);
    expect(find(runtime.getSnapshot().tree, 'Slider')).toMatchObject({ id: control.id, props: { value: 30, onChange: control.props.onChange } });
    expect(await runtime.dispatch({ type: 'select', nodeId: tab.id, eventId: tab.props.onChange, value: 'B' }, ready.version))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ qty: 30, tab: 'B' });
    expect(compiler.append('</Box>\n')).toEqual({});
    expect(compiler.finish()).toEqual({});
    expect({ ...ready, version: 1 }).toEqual(compileSource(compiler.source, answerId, 'legacy'));
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 直接面板等待后置声明时连带暂扣外层页签，普通容器仍可局部渲染', protocol => {
  const view = `<Box>${slider}${startTabs('外层')}${startTabs('内层')}<Value value={later} />${panel}</Tabs>${panel}</Tabs>` +
    '<Row><Text content="先显示" /><Value value={later} /></Row></Box>';
  const [prefix, tail] = phases(protocol, view, 'const later = qty + 4;');
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const pending = compiler.append(prefix);
  expect(pending.diagnostics).toBeUndefined();
  expect(inspectPlan(pending.snapshot!).root.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Row']);
  expect(find(inspectPlan(pending.snapshot!).root, 'Row')?.children?.map(node => node.type)).toEqual(['Text']);
  expect(compiler.hasUnresolvedErrors).toBe(false);

  const ready = compiler.append(tail);
  expect(ready.diagnostics).toBeUndefined();
  const outer = find(inspectPlan(ready.snapshot!).root, 'Tabs')!;
  expect(outer.children.map(node => node.type)).toEqual(['Tabs', 'Text']);
  expect(outer.children[0].children?.map(node => node.type)).toEqual(['Value', 'Text']);
  expect(compiler.finish()).toEqual({});
  expect({ ...ready.snapshot, version: 1 }).toEqual(compileSource(prefix + tail, answerId, protocol));
});

it.each([`${startTabs('缺面板')}${panel}</Tabs>`, `${startTabs('空页签').slice(0, -1)} />`])(
  '已闭合的残缺页签仍然拒绝（%s）', view => {
    const source = liveFence(script) + slider + '\n' + view + '\n';
    const compiler = new SourceCompiler(answerId, { protocol: 'legacy', recover: true });
    const result = compiler.append(source);
    expect(result.diagnostics).toMatchObject([{ stage: 'validate', message: '面板数必须与选项数一致' }]);
    expect(find(inspectPlan(result.snapshot!).root, 'Slider')).toBeDefined();
    expect(find(inspectPlan(result.snapshot!).root, 'Tabs')).toBeUndefined();
    expect(compiler.finish()).toEqual({});
    expect(compiler.hasUnresolvedErrors).toBe(true);
    expect(() => compileSource(source, answerId, 'legacy')).toThrow('面板数必须与选项数一致');
  },
);

it('等待中的页签不会执行内容，闭合后的候选仍须通过原有权限校验', () => {
  const compiler = new SourceCompiler(answerId, { protocol: 'legacy', recover: true });
  compiler.append(liveFence(script) + slider + '\n');
  expect(compiler.append(`${startTabs('权限')}<Text content={globalThis.secret} />`)).toEqual({});
  const closed = compiler.append(panel + '</Tabs>\n');
  expect(closed.diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ stage: 'compile', message: '该引用必须是已声明的值或允许的原生能力' }),
  ]));
  expect(compiler.hasUnresolvedErrors).toBe(true);
  expect(() => compileSource(compiler.source, answerId, 'legacy')).toThrow('该引用必须是已声明的值或允许的原生能力');
});

it('等待中的页签仍计算到模板节点预算', () => {
  const compiler = new SourceCompiler(answerId, { protocol: 'legacy', recover: true });
  const result = compiler.append(liveFence(script) + startTabs('预算') + panel.repeat(maxTemplateNodes));
  expect(result.diagnostic).toMatchObject({ stage: 'compile', message: `模板最多 ${maxTemplateNodes} 个节点` });
  expect(result.snapshot).toBeUndefined();
});
