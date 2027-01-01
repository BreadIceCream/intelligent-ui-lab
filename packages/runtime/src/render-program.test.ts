import { expect, it, vi } from 'vitest';
import { modelProtocols, validateProgram, type ModelProtocol } from '@iui/protocol';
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

it.each(modelProtocols)('%s 同一渲染入口一次求值，结果与无入口的旧回放一致', async protocol => {
  const program = example(protocol);
  const { render, ...legacy } = program;
  expect(render).toBeTruthy();
  expect(program.views).toHaveLength(2);
  const js = await createQuickJSEngine();
  const evaluate = vi.fn(js.evaluate);
  const runtime = new RuntimeController('answer', { evaluate, dispose: () => js.dispose() });
  const previous = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(JSON.parse(JSON.stringify(program)))).toMatchObject({ status: 'committed' });
    expect(await previous.apply(legacy)).toMatchObject({ status: 'committed' });
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0][0]).toContain(render);
    for (const n of [0, 3]) {
      expect(await runtime.setState('n', n)).toMatchObject({ status: 'committed' });
      expect(await previous.setState('n', n)).toMatchObject({ status: 'committed' });
      const { tree, state, outputs } = previous.getSnapshot();
      expect(runtime.getSnapshot()).toMatchObject({ tree, state, outputs });
    }
    expect(evaluate).toHaveBeenCalledTimes(3);
  } finally {
    runtime.dispose();
    previous.dispose();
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
    expect(first.snapshot?.render).toBeTruthy();
    expect(await runtime.apply(first.snapshot)).toMatchObject({ status: 'committed' });
    const children = () => runtime.getSnapshot().tree!.children!.find(node => node.type === 'Box')!.children!;
    const slider = children()[0];
    if (slider.type !== 'Slider') throw new Error('缺少滑块');
    expect(await runtime.dispatch({
      type: 'change', nodeId: slider.id, eventId: slider.props.onChange, value: 30,
    }, runtime.getSnapshot().version)).toMatchObject({ status: 'committed' });
    const edited = children()[0];
    const next = compiler.append(raw.slice(boundary));
    expect(next.snapshot?.render).toBeTruthy();
    expect(await runtime.apply(next.snapshot)).toMatchObject({ status: 'committed' });
    expect(children()[0]).toBe(edited);
    expect(children()[1]).toMatchObject({ type: 'Value', props: { value: 86 } });
    expect(compiler.source).toBe(raw);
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
    '<Box><Show when={open}>{[1].map(i=><Text key={i} content={String(i)}/>)}</Show></Box>\n@@end\n', 'answer', 'cfg');
  program.views![0].source = 'throw new Error("private")';
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    const before = runtime.getSnapshot();
    expect(await runtime.setState('open', true)).toMatchObject({ status: 'rejected' });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot().state).toBe(before.state);
  } finally { runtime.dispose(); }
});

it('伪造节点、漏掉视图、超限、越权或抛错都不能绕过程序审核或降级重试', async () => {
  const program = example('cfg');
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    const before = runtime.getSnapshot();
    for (const render of [
      'node(999);' + program.render,
      program.render!.replace('view(0);', ''),
      'for(let i=0;i<34000;i++)node(0);' + program.render,
      'document.title = "untrusted";' + program.render,
      'throw new Error("private")',
    ]) {
      expect(await runtime.apply({ ...program, version: 2, render })).toMatchObject({ status: 'rejected' });
      const after = runtime.getSnapshot();
      expect(after.version).toBe(1);
      expect(after.tree).toBe(before.tree);
      expect(after.state).toBe(before.state);
    }
  } finally { runtime.dispose(); }
});

it('视图段只接受自有数据字段，不能借访问器或原型伪装视图结果', async () => {
  const program = example('cfg');
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    for (const source of ['return { get view(){return []} };', 'return Object.create({view:[]});']) {
      program.views![0].source = source;
      expect(await runtime.apply(program)).toMatchObject({ status: 'rejected' });
      expect(runtime.getSnapshot().version).toBe(0);
    }
  } finally { runtime.dispose(); }
});

it('静态字段共享已验证的值，长文本不重复收取输出预算', async () => {
  const program = compileSource('@@js\nconst label="a".repeat(40000);\n@@end\n@@jsx\n' +
    '<Box><Text content={label}/><Text content={label}/></Box>\n@@end\n', 'answer', 'cfg');
  const runtime = new RuntimeController('answer', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    expect(runtime.getSnapshot().tree!.children![0].children!.map(node => node.props))
      .toEqual([{ content: 'a'.repeat(40000) }, { content: 'a'.repeat(40000) }]);
  } finally { runtime.dispose(); }
});

it('入口与渲染字段受快照校验和 UTF-8 预算限制', () => {
  const program = example('cfg');
  for (const render of ['', true, {}, '列'.repeat(90000)]) {
    expect(validateProgram({ ...program, render }).ok).toBe(false);
  }
  expect(validateProgram({ ...program, outputs: [...program.outputs, '$ui.nodes'] }).ok).toBe(false);
});
