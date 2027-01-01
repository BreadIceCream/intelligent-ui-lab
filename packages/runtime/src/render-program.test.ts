import { expect, it, vi } from 'vitest';
import { modelProtocols, validateProgram, type ModelProtocol, type ProgramSnapshot } from '@iui/protocol';
import { compileSource, SourceCompiler } from '../../compiler/src/index';
import { RuntimeController } from './controller';
import { createQuickJSEngine } from './quickjs';

function example(protocol: ModelProtocol) {
  const js = 'const [n,setN]=useState(2);';
  const jsx = '<Box><Slider label="数量" value={n} onChange={setN}/><Value value={n*2}/>' +
    '{[1,2].map(x=><Text key={x} content={String(x*n)}/>)}' +
    '{n>0?<Value value={n+2}/>:null}</Box>';
  const raw = protocol === 'json' ? JSON.stringify({ blocks: [{ js }, { jsx }] })
    : protocol === 'cfg' ? ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n')
    : ['```js live', js, '```', '', jsx, ''].join('\n');
  return compileSource(raw, 'answer', protocol);
}

it.each(modelProtocols)('%s 每次渲染只执行一次程序并返回完整界面', async protocol => {
  const program = example(protocol);
  expect(program).toMatchObject({ schemaVersion: 2, regions: expect.arrayContaining([expect.any(Object), expect.any(Object)]) });
  for (const property of ['root', 'render', 'views', 'targets']) expect(program).not.toHaveProperty(property);
  const js = await createQuickJSEngine();
  const evaluate = vi.fn(js.evaluate);
  const runtime = new RuntimeController('answer', { evaluate, dispose: () => js.dispose() });
  try {
    expect(await runtime.apply(JSON.parse(JSON.stringify(program)))).toMatchObject({ status: 'committed' });
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate).toHaveBeenLastCalledWith(program.source, { n: 2 }, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' });
    const content = () => runtime.getSnapshot().tree?.children?.find(node => node.type === 'Box')?.children
      ?.map(node => [node.type, node.props]);
    const children = (n: number) => [
      ['Slider', expect.objectContaining({ label: '数量', value: n })], ['Value', expect.objectContaining({ value: n * 2 })],
      ['Text', expect.objectContaining({ content: String(n) })], ['Text', expect.objectContaining({ content: String(n * 2) })],
      ...(n > 0 ? [['Value', expect.objectContaining({ value: n + 2 })]] : []),
    ];
    expect(content()).toEqual(children(2));
    expect(await runtime.setState('n', 0)).toEqual({ status: 'committed' });
    expect(content()).toEqual(children(0));
    expect(await runtime.setState('n', 3)).toEqual({ status: 'committed' });
    expect(content()).toEqual(children(3));
    expect(evaluate).toHaveBeenCalledTimes(3);
    expect(runtime.getSnapshot().outputs).not.toHaveProperty('$ui');
  } finally {
    runtime.dispose();
  }
});

it.each(modelProtocols)('%s 开放容器先发布可执行滑块，追加的华氏温度读取交互后的值', async protocol => {
  const js = 'const [c,setC]=useState(20);';
  const jsx = '<Box><Slider label="摄氏温度" value={c} onChange={setC}/><Value value={c*1.8+32}/></Box>';
  const raw = protocol === 'json' ? JSON.stringify({ blocks: [{ js }, { jsx }] })
    : protocol === 'cfg' ? ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n')
    : ['```js live', js, '```', '', jsx, ''].join('\n');
  const boundary = raw.indexOf('<Value');
  const compiler = new SourceCompiler('answer', { protocol, recover: true });
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    const first = compiler.append(raw.slice(0, boundary));
    expect(first.snapshot?.schemaVersion).toBe(2);
    expect(await runtime.apply(first.snapshot)).toMatchObject({ status: 'committed' });
    const children = () => runtime.getSnapshot().tree!.children!.find(node => node.type === 'Box')!.children!;
    const slider = children()[0];
    if (slider.type !== 'Slider') throw new Error('缺少滑块');
    expect(await runtime.dispatch({
      type: 'change', nodeId: slider.id, eventId: slider.props.onChange, value: 30,
    }, runtime.getSnapshot().version)).toMatchObject({ status: 'committed' });
    const edited = children()[0];
    const next = compiler.append(raw.slice(boundary));
    expect(next.snapshot?.schemaVersion).toBe(2);
    expect(await runtime.apply(next.snapshot)).toMatchObject({ status: 'committed' });
    expect(children()[0]).toBe(edited);
    expect(children()[1]).toMatchObject({ type: 'Value', props: { value: 86 } });
    expect(compiler.source).toBe(raw);
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 流中编辑、重排行并追加内容，删除后拒绝旧事件', async protocol => {
  const js = 'const [rows,setRows]=useState([{id:"a",note:""},{id:"b",note:""}]);';
  const jsx = '<Box>{rows.map(row => <Input key={row.id} label={row.id} value={row.note} ' +
    'onChange={value=>setRows(all=>all.map(r=>r.id===row.id?{...r,note:value}:r))}/>)}</Box>';
  const extra = '<Value value={rows.length}/>';
  const [start, end] = protocol === 'json' ? [`{"blocks":[${JSON.stringify({ js })},${JSON.stringify({ jsx })},`, `${JSON.stringify({ jsx: extra })}]}`]
    : protocol === 'cfg' ? [`@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`, `@@jsx\n${extra}\n@@end\n`]
    : [`\`\`\`js live\n${js}\n\`\`\`\n\n${jsx}\n`, `${extra}\n`];
  const compiler = new SourceCompiler('answer', { protocol, recover: true });
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  const children = () => runtime.getSnapshot().tree!.children!.find(node => node.type === 'Box')!.children!;
  try {
    const first = compiler.append(start);
    expect(await runtime.apply(first.snapshot)).toEqual({ status: 'committed' });
    const [original, second] = children();
    if (original.type !== 'Input') throw Error('缺少可编辑行');
    const input = { type: 'input' as const, nodeId: original.id, eventId: original.props.onChange, value: '留存备注' };
    expect(await runtime.dispatch(input, runtime.getSnapshot().version)).toEqual({ status: 'committed' });
    const edited = children()[0];
    expect(edited).toMatchObject({ id: original.id, props: { value: input.value } });
    const rows = [
      { id: 'b', note: '' }, { id: 'a', note: input.value },
    ];
    expect(await runtime.setState('rows', rows)).toEqual({ status: 'committed' });
    expect(children()[0]).toBe(second);
    expect(children()[1]).toBe(edited);
    expect(await runtime.apply(compiler.append(end).snapshot)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.find(node => node.type === 'Value')).toMatchObject({ type: 'Value', props: { value: 2 } });
    expect(children()[1]).toBe(edited);
    expect(await runtime.setState('rows', rows.slice(0, 1))).toEqual({ status: 'committed' });
    const before = runtime.getSnapshot();
    expect(await runtime.dispatch(input, before.version)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(runtime.getSnapshot()).toMatchObject({ state: before.state, eventCount: 1 });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
  } finally { runtime.dispose(); }
});

it('提取局部函数后保持内联列表的交互结果，已删除行的旧事件失效', async () => {
  const row = 'id => <Button key={id} label={id} onClick={() => setRows(prev => prev.filter(x=>x!==id))}/>';
  const run = async (inline: boolean) => {
    const program = compileSource([
      '@@js', 'const [rows,setRows]=useState(["甲","乙"]);', inline ? '' : 'const renderRow=' + row + ';',
      '@@end', '@@jsx', '<Box>{rows.map(' + (inline ? row : 'renderRow') + ')}</Box>', '@@end', '',
    ].join('\n'), 'answer', 'cfg');
    const runtime = new RuntimeController('answer', await createQuickJSEngine());
    try {
      expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
      const children = () => runtime.getSnapshot().tree!.children![0].children!;
      const [first, second] = children();
      if (first.type !== 'Button') throw new Error('缺少操作按钮');
      const click = { type: 'click' as const, nodeId: first.id, eventId: first.props.onClick };
      expect(await runtime.dispatch(click, 1)).toMatchObject({ status: 'committed' });
      expect(children()).toHaveLength(1);
      expect(children()[0]).toBe(second);
      expect(await runtime.dispatch(click, 1)).toMatchObject({ status: 'rejected' });
      const { state, eventCount } = runtime.getSnapshot();
      return { state, eventCount, button: children()[0].props };
    } finally { runtime.dispose(); }
  };
  const inline = await run(true);
  expect(inline).toMatchObject({ state: { rows: ['乙'] }, eventCount: 1, button: { label: '乙' } });
  expect(await run(false)).toEqual(inline);
});

it('隐藏分支不执行动态视图，显示时抛错不提交', async () => {
  const program = compileSource('@@js\nconst [open,setOpen]=useState(false);\n@@end\n@@jsx\n' +
    '<Box><Show when={open}>{[1].map(i=><Text key={i} content={String(i.missing.property)}/>)}</Show></Box>\n@@end\n', 'answer', 'cfg');
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    const before = runtime.getSnapshot();
    expect(before.tree?.children?.[0].children?.[0]).toMatchObject({ type: 'Show', props: { when: false }, children: [] });
    expect(await runtime.setState('open', true)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot().state).toBe(before.state);
  } finally { runtime.dispose(); }
});

it('动态树的事件标识与写权限由宿主按声明校验', async () => {
  const rowId = JSON.stringify(['rows', [[0, 'a']]]);
  const root = { id: 'root', type: 'Box', props: {}, children: [
    { id: rowId, type: 'Input', props: { label: '备注', value: '初值' } },
  ] };
  const program: ProgramSnapshot = {
    schemaVersion: 2, version: 1, answerId: 'answer', states: { note: '初值', privateValue: '保存' },
    outputs: [], collections: {}, bindings: [], sites: [{ id: 'root', type: 'Box', fields: [] }],
    regions: [{ id: 'rows', sites: [{ type: 'Input', fields: ['value'], writes: ['note'] }] }],
    source: `if (state.$target) return { note: state.$event, privateValue: state.$event }; return { $ui: ${JSON.stringify(root)} };`,
  };
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const before = runtime.getSnapshot();
    const row = before.tree?.children?.[0];
    if (row?.type !== 'Input') throw Error('缺少可编辑行');
    expect(await runtime.dispatch({ type: 'input', nodeId: row.id, eventId: row.props.onChange, value: '新备注' }, 1))
      .toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
    const forged = structuredClone(root);
    Object.assign(forged.children[0].props, { onChange: row.props.onChange });
    expect(await runtime.apply({ ...program, version: 2, source: `return { $ui: ${JSON.stringify(forged)} };` }))
      .toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot()).toMatchObject({ version: 1, state: before.state, eventCount: 0, lastEvent: null });
  } finally { runtime.dispose(); }
});

it('使用程序返回的静态树层级、顺序和属性', async () => {
  const program: ProgramSnapshot = {
    schemaVersion: 2, version: 1, answerId: 'answer', states: { nested: false },
    outputs: ['readout'], collections: {}, bindings: [], regions: [],
    sites: [
      { id: 'root', type: 'Box', fields: [] }, { id: 'label', type: 'Text', fields: [] },
      { id: 'reading', type: 'Value', fields: ['value'] }, { id: 'section', type: 'Box', fields: [] },
    ],
    source: `
      const label = { id: 'label', type: 'Text', props: { content: state.nested ? '后文' : '前文' } };
      const reading = { id: 'reading', type: 'Value', props: { value: 86 } };
      const children = state.nested ? [{ id: 'section', type: 'Box', props: {}, children: [reading, label] }] : [label, reading];
      return { readout: 20, $ui: { id: 'root', type: 'Box', props: {}, children } };
    `,
  };
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot()).toMatchObject({ outputs: { readout: 20 }, tree: { children: [
      { id: 'label', props: { content: '前文' } }, { id: 'reading', props: { value: 86 } },
    ] } });
    expect(await runtime.setState('nested', true)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot()).toMatchObject({ outputs: { readout: 20 }, tree: { children: [{ id: 'section', children: [
      { id: 'reading', props: { value: 86 } }, { id: 'label', props: { content: '后文' } },
    ] }] } });
  } finally { runtime.dispose(); }
});

it('伪造节点、遗漏输出、超限、越权和执行错误保留最后一个有效版本', async () => {
  const program = example('cfg');
  const engine = await createQuickJSEngine();
  const evaluate = vi.fn(engine.evaluate);
  const runtime = new RuntimeController('answer', { evaluate, dispose: engine.dispose });
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    const before = runtime.getSnapshot();
    const outputs = [...program.outputs, '$ui'];
    const rendered = await engine.evaluate(program.source, { n: 2 }, outputs, { ...program.collections, $ui: 'ui' });
    const { $ui, ...named } = rendered;
    const makeSource = (mutate: (tree: typeof wireTree) => void) => {
      const tree = structuredClone(wireTree);
      mutate(tree);
      return `return ${JSON.stringify({ ...named, $ui: tree })};`;
    };
    type WireNode = { id: string; props: Record<string, unknown>; children: WireNode[] };
    const wireTree = $ui as unknown as WireNode;
    for (const [source, phase] of [
      [`return ${JSON.stringify(named)};`, 'output'],
      [makeSource(tree => { tree.children[0].id = 'unknown-node'; }), 'tree'],
      [makeSource(tree => { tree.children[0].children[0].props.onChange = 'invented-event'; }), 'tree'],
      [makeSource(tree => { tree.children[0].children[0].props.value = 3; }), 'tree'],
      [makeSource(tree => { delete tree.children[0].children[1].props.value; }), 'tree'],
      [makeSource(tree => { tree.children[0].children[1].props.unknown = true; }), 'tree'],
      [makeSource(tree => { const nodes = tree.children[0].children; nodes[3].id = nodes[2].id; }), 'tree'],
      [makeSource(tree => { tree.children[0].children[2].id = JSON.stringify(['missing-region', [[0, 'x']]]); }), 'tree'],
      [makeSource(tree => { tree.children[0].children[2].id = JSON.stringify([program.regions[0].id, [[0, 'missing-parent'], [0, 'x']]]); }), 'tree'],
      [`const result = ${JSON.stringify(rendered)}; result.$ui.children[0].children[2].props.content = '列'.repeat(1_000_000); return result;`, 'output'],
      ['document.title = "untrusted";' + program.source, 'evaluation'],
      ['throw new Error("private")', 'evaluation'],
    ]) {
      evaluate.mockClear();
      expect(await runtime.apply({ ...program, version: 2, source })).toMatchObject({ status: 'rejected', diagnostic: { phase } });
      expect(evaluate).toHaveBeenCalledTimes(1);
      const after = runtime.getSnapshot();
      expect(after.version).toBe(1);
      expect(after.tree).toBe(before.tree);
      expect(after.state).toBe(before.state);
      expect(after.outputs).toBe(before.outputs);
      expect(after.program).toBe(before.program);
    }
    evaluate.mockClear();
    expect(await runtime.apply({ ...program, schemaVersion: 1, version: 2, root: $ui })).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'program', path: '$.schemaVersion' },
    });
    expect(evaluate).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().tree).toBe(before.tree);
  } finally { runtime.dispose(); }
});

it('整树结果拒绝访问器、继承字段和非法原型', async () => {
  const program = example('cfg');
  const engine = await createQuickJSEngine();
  const runtime = new RuntimeController('answer', engine);
  try {
    const outputs = [...program.outputs, '$ui'];
    const rendered = await engine.evaluate(program.source, program.states, outputs, { ...program.collections, $ui: 'ui' });
    for (const mutate of [
      `Object.defineProperty(result, '$ui', { get() { throw new Error('private'); } }); return result;`,
      `const tree = result.$ui; delete result.$ui; return Object.assign(Object.create({ $ui: tree }), result);`,
      `Object.defineProperty(result.$ui.props, 'gap', { get() { throw new Error('private'); } }); return result;`,
      `Object.setPrototypeOf(result.$ui.children[0], { props: {} }); return result;`,
    ]) {
      const source = `const result = ${JSON.stringify(rendered)}; ${mutate}`;
      expect(await runtime.apply({ ...program, source })).toMatchObject({ status: 'rejected' });
      expect(runtime.getSnapshot().version).toBe(0);
    }
  } finally { runtime.dispose(); }
});

it('整树保留多个节点对同一长文本的完整读数', async () => {
  const program = compileSource('@@js\nconst label="a".repeat(40000);\n@@end\n@@jsx\n' +
    '<Box><Text content={label}/><Text content={label}/></Box>\n@@end\n', 'answer', 'cfg');
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    expect(runtime.getSnapshot().tree!.children![0].children!.map(node => node.props))
      .toEqual([{ content: 'a'.repeat(40000) }, { content: 'a'.repeat(40000) }]);
  } finally { runtime.dispose(); }
});

it('完整程序入口受 UTF-8 预算及保留名称限制', () => {
  const program = example('cfg');
  for (const source of ['', true, {}, '列'.repeat(90000)]) {
    expect(validateProgram({ ...program, source }).ok).toBe(false);
  }
  expect(validateProgram({ ...program, outputs: [...program.outputs, '$ui'] }).ok).toBe(false);
});
