import { collectionOutputKinds, modelProtocols, validateProgram, type ModelProtocol, type UIEvent, type UINode } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController, readControlEvent } from '../../runtime/src/index';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { readOutputValues } from '../../runtime/src/output-values';
import { compileSource } from './index';

function source(protocol: ModelProtocol, code: string, view: string) {
  if (protocol === 'legacy') return ['```js live', code, '```', view].join('\n');
  if (protocol === 'cfg') return ['@@js', code, '@@end', '@@jsx', view, '@@end', ''].join('\n');
  return JSON.stringify({ blocks: [{ js: code }, { jsx: view }] });
}

function find<T extends UINode['type']>(tree: UINode | null, type: T, label?: string): Extract<UINode, { type: T }> {
  const pending = tree ? [tree] : [];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === type && (label === undefined || ('label' in node.props && node.props.label === label))) {
      return node as Extract<UINode, { type: T }>;
    }
    pending.push(...(node.children ?? []));
  }
  throw Error(`控件未找到 ${type} ${label ?? ''}`);
}

const code = `
  const [amount, setAmount] = useState(2);
  const [city, setCity] = useState("a");
  const [tab, setTab] = useState("cities");
  const [tags, setTags] = useState([]);
  const [range, setRange] = useState([2, 4]);
  const paneOptions = [{label:"城市",value:"cities"},{label:"区间",value:"range"}];
  const cityOptions = ["a", "b"].map(value => ({label:"城市 " + value,value}));
  const result = (range[1] - range[0]) * amount + tags.length;
`;
const view = `<Box>
  <NumberInput label="数量" value={amount} onChange={setAmount} min={1} max={20} step={0.5}/>
  <Tabs label="设置" options={paneOptions} value={tab} onChange={setTab}>
    <Box><Combobox label="城市" options={cityOptions} value={city} onChange={setCity}/>
      <MultiSelect label="标签" options={[{label:"看展",value:"art"},{label:"散步",value:"walk"}]} value={tags} onChange={setTags}/></Box>
    <Box><RangeSlider label="区间" value={range} onChange={next=>setRange(next)} min={0} max={10} step={1}/></Box>
  </Tabs>
  <Value value={result}/>
</Box>`;

it.each(modelProtocols)('%s 通过 QuickJS 计算新控件、支持记录选项并封锁非活动面板', async protocol => {
  const program = compileSource(source(protocol, code, view), 'foundational', protocol);
  expect(collectionOutputKinds(program)).toMatchObject({ paneOptions: 'option[]', cityOptions: 'option[]' });
  expect(program.targets).toEqual(expect.arrayContaining([
    expect.objectContaining({ prop: 'value', state: 'tags' }), expect.objectContaining({ prop: 'value', state: 'range' }),
  ]));
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const initial = controller.getSnapshot();
    const { tree } = initial;
    const city = find(tree, 'Combobox');
    const tags = find(tree, 'MultiSelect');
    const range = find(tree, 'RangeSlider');
    const tab = find(tree, 'Tabs');
    const amount = find(tree, 'NumberInput');
    type ValueEvent = Exclude<UIEvent, { type: 'click' }>;
    const send = (node: typeof city | typeof tags | typeof range | typeof tab | typeof amount, payload: ValueEvent['value'], type: ValueEvent['type']) =>
      controller.dispatch({ nodeId: node.id, eventId: node.props.onChange, type, value: payload } as UIEvent, 1);
    const reject = { status: 'rejected', diagnostic: { phase: 'event' } };

    expect(await send(range, [2, 8], 'range')).toMatchObject(reject);
    expect(await send(city, '城市 b', 'select')).toMatchObject(reject);
    expect(await send(tags, ['unknown'], 'multiSelect')).toMatchObject(reject);
    expect(await send(amount, 2.25, 'change')).toMatchObject(reject);
    expect(controller.getSnapshot().tree).toBe(tree);
    expect(controller.getSnapshot().eventCount).toBe(0);

    expect(await send(city, 'b', 'select')).toEqual({ status: 'committed' });
    expect(await send(amount, 2.5, 'change')).toEqual({ status: 'committed' });
    const mutable = ['art'];
    const pending = send(tags, mutable, 'multiSelect');
    mutable.push('walk');
    expect(await pending).toEqual({ status: 'committed' });
    expect(controller.getSnapshot().state.tags).toEqual(['art']);
    expect(await send(tab, 'range', 'select')).toEqual({ status: 'committed' });
    expect(await send(tags, [], 'multiSelect')).toMatchObject(reject);
    expect(await send(range, [3, 2], 'range')).toMatchObject(reject);
    expect(await send(range, [2, 11], 'range')).toMatchObject(reject);
    expect(await send(range, [2, 8], 'range')).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { amount: 2.5, city: 'b', tags: ['art'], tab: 'range', range: [2, 8] }, eventCount: 5 });
    expect(find(controller.getSnapshot().tree, 'Value').props.value).toBe(16);

    const continuation = compileSource(source(protocol, code, view + '\n<Text>后续说明</Text>'), program.answerId, protocol);
    expect(await controller.apply({ ...continuation, version: 2 })).toEqual({ status: 'committed' });
    const next = controller.getSnapshot();
    expect(next).toMatchObject({ version: 2, state: { range: [2, 8], tags: ['art'] }, eventCount: 5 });
    expect(find(next.tree, 'Value').props.value).toBe(16);
    expect(await send(range, [2, 6], 'range')).toEqual({ status: 'ignored' });
    expect(controller.getSnapshot()).toBe(next);
  } finally { controller.dispose(); }
});

const rows = `
  const [items, setItems] = useState([{id:"a",span:[1,4],flags:[]},{id:"b",span:[2,5],flags:[]}]);
  const allowed = [{label:"提醒", value:"notice"},{label:"关注",value:"watch"}];
  const total = items.reduce((sum, row) => sum + row.span[1] - row.span[0] + row.flags.length, 0);
`;
const list = `<Box>{items.map(row => <Card key={row.id}>
  <RangeSlider label={"区间" + row.id} value={row.span} max={10}
    onChange={next => setItems(all => all.map(entry => entry.id === row.id ? {...entry, span: next[1] === 9 ? [1, 11] : next} : entry))}/>
  <MultiSelect label={"标签" + row.id} options={allowed} value={row.flags}
    onChange={next => setItems(all => all.map(entry => entry.id === row.id ? {...entry, flags: next} : entry))}/>
  <Button label={"删除" + row.id} onClick={() => setItems(all => all.filter(entry => entry.id !== row.id))}/>
</Card>)}<Value value={total}/></Box>`;

it.each(modelProtocols)('%s 动态行的集合载荷只更新指定行，回滚非法求值', async protocol => {
  const program = compileSource(source(protocol, rows, list), 'foundational-dynamic', protocol);
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const initial = controller.getSnapshot();
    const range = find(initial.tree, 'RangeSlider', '区间a');
    const tags = find(initial.tree, 'MultiSelect', '标签b');
    const event = { nodeId: range.id, eventId: range.props.onChange, type: 'range' } as const;
    expect(await controller.dispatch({ ...event, value: [1, 9] }, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(controller.getSnapshot().tree).toBe(initial.tree);
    expect(controller.getSnapshot().state).toBe(initial.state);
    expect(controller.getSnapshot().eventCount).toBe(0);
    expect(await controller.dispatch({ ...event, value: [1, 7] }, 1)).toEqual({ status: 'committed' });
    expect(await controller.dispatch({ nodeId: tags.id, eventId: tags.props.onChange, type: 'multiSelect', value: ['watch'] }, 1))
      .toEqual({ status: 'committed' });
    expect(controller.getSnapshot().state.items).toEqual([{ id: 'a', span: [1, 7], flags: [] }, { id: 'b', span: [2, 5], flags: ['watch'] }]);
    expect(find(controller.getSnapshot().tree, 'RangeSlider', '区间a')).toMatchObject({ id: range.id, props: { onChange: range.props.onChange } });
    expect(find(controller.getSnapshot().tree, 'Value').props.value).toBe(10);

    const remove = find(controller.getSnapshot().tree, 'Button', '删除a');
    expect(await controller.dispatch({ nodeId: remove.id, eventId: remove.props.onClick, type: 'click' }, 1)).toEqual({ status: 'committed' });
    const remaining = controller.getSnapshot();
    expect(remaining.state.items).toEqual([{ id: 'b', span: [2, 5], flags: ['watch'] }]);
    expect(await controller.dispatch({ ...event, value: [2, 3] }, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(controller.getSnapshot().state).toBe(remaining.state);
    expect(controller.getSnapshot().eventCount).toBe(remaining.eventCount);
    expect(find(controller.getSnapshot().tree, 'MultiSelect', '标签b').id).toBe(tags.id);
  } finally { controller.dispose(); }
});

it('保留字符串集合复用，并拒绝伪造受控数组状态或其他直接集合绑定', async () => {
  const settings = 'const [selected,setSelected]=useState("甲"); const [series,setSeries]=useState([1,2]); const labels=["甲","乙"];';
  const markup = '<Box><Combobox label="地区" options={labels} value={selected} onChange={setSelected}/>' +
    '<BarChart label="对比" labels={labels} values={series}/></Box>';
  const program = compileSource(source('legacy', settings, markup), 'shared-collection', 'legacy');
  expect(collectionOutputKinds(program)).toMatchObject({ labels: 'stringOption[]', series: 'number[]' });
  const derived = program.targets.find(target => target.prop === 'values')!;
  expect(validateProgram({ ...program, targets: program.targets.map(target => target === derived ? {
    nodeId: target.nodeId, prop: target.prop, state: 'series',
  } : target) })).toMatchObject({ ok: false, error: { message: '集合属性只能绑定派生输出' } });

  const registered = compileSource(source('cfg', code, view), 'foundational', 'cfg');
  for (const invalid of [{ tags: [1] }, { tags: ['art', 'art'] }, { range: [4, 2] }, { range: [1, 2, 3] }]) {
    expect(validateProgram({ ...registered, states: { ...registered.states, ...invalid } })).toMatchObject({
      ok: false, error: { message: '状态初值的类型与节点属性不兼容' },
    });
  }
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(find(controller.getSnapshot().tree, 'Combobox').props.options).toEqual(['甲', '乙']);
  } finally { controller.dispose(); }
});

it('隐藏选项与可见集合共享一次求值时，仍拒绝无效的字符串选项', async () => {
  const settings = `const [invalid,setInvalid]=useState(false);
    const [selected,setSelected]=useState("甲");
    const options=invalid ? ["甲","甲"] : ["甲","乙"];`;
  const markup = `<Box><Checkbox label="重复选项" checked={invalid} onChange={setInvalid}/>
    <Show when={false}><Select label="隐藏选择器" options={options} value={selected} onChange={setSelected}/></Show>
    <Table caption="可见表格" columns={options} rows={[]}/></Box>`;
  const program = compileSource(source('cfg', settings, markup), 'shared-options', 'cfg');
  expect(program.outputs).toEqual(['options']);
  expect(collectionOutputKinds(program)).toEqual({ options: 'stringOption[]' });
  const engine = await createQuickJSEngine();
  const controller = new RuntimeController(program.answerId, engine);
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const committed = controller.getSnapshot();
    const checkbox = find(committed.tree, 'Checkbox');
    expect(await controller.dispatch({ type: 'check', nodeId: checkbox.id, eventId: checkbox.props.onChange, value: true }, 1))
      .toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
    expect(controller.getSnapshot().tree).toBe(committed.tree);
    expect(controller.getSnapshot().state).toBe(committed.state);
    expect(controller.getSnapshot().eventCount).toBe(0);

    const kinds = collectionOutputKinds(program);
    for (const invalid of [[], ['甲', '甲'], [{ label: '甲', value: '甲' }]]) {
      expect(readOutputValues({ options: invalid }, ['options'], kinds)).toMatchObject({ ok: false, code: 'output' });
      await expect(engine.evaluate(`return { options: ${JSON.stringify(invalid)} };`, {}, ['options'], kinds))
        .rejects.toMatchObject({ code: 'output' });
    }
    expect(readOutputValues({ options: ['甲', '乙'] }, ['options'], kinds))
      .toEqual({ ok: true, outputs: { options: ['甲', '乙'] } });
  } finally { controller.dispose(); }
});

it('事件快照和派生选项拒绝访问器、非有限、稀疏、混合类型和超限结构', async () => {
  let accessed = false;
  const getter = Object.defineProperty(['x'], 0, { get() { accessed = true; return 'x'; }, enumerable: true });
  for (const value of [getter, [, 'x'], ['x', 'x'], ['很'.repeat(25_000)], [{ value: 'x' }]]) {
    expect(readControlEvent({ type: 'multiSelect', nodeId: 'node', eventId: 'e1', value })).toMatchObject({ ok: false });
  }
  for (const value of [[1, Infinity], [1, , 2], [1, 2, 3], [3, 2]]) {
    expect(readControlEvent({ type: 'range', nodeId: 'node', eventId: 'e1', value })).toMatchObject({ ok: false });
  }
  expect(accessed).toBe(false);
  const engine = await createQuickJSEngine();
  try {
    for (const options of ['["a", {label:"B",value:"b"}]', '[{label:"A",value:"a",extra:true}]',
      '[,{label:"A",value:"a"}]', '[{get label() { throw Error("getter"); },value:"a"}]', '["a", "a"]']) {
      await expect(engine.evaluate(`return { options: ${options} };`, {}, ['options'], { options: 'option[]' }))
        .rejects.toMatchObject({ code: 'output' });
    }
    await expect(engine.evaluate('return { options: ["汉".repeat(23_000)] };', {}, ['options'], { options: 'option[]' }))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate('return { options: [{label:"全名", value:"id"}] };', {}, ['options'], { options: 'option[]' }))
      .resolves.toEqual({ options: [{ label: '全名', value: 'id' }] });
  } finally { engine.dispose(); }
});
