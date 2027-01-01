import { observedWrites } from './observe-test-action';
import { expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol, type UINode } from '@iui/protocol';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { RuntimeController } from '../../runtime/src/controller';
import { compileSource, SourceCompiler } from './index';

function raw(protocol: ModelProtocol, js: string, jsx: string) {
  if (protocol === 'legacy') return ['```js live', js, '```', jsx, ''].join('\n');
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, { jsx }] });
  return ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
}
const tasks = `
const [done,change] = useState({a:false,b:false});
const [note,setNote] = useState("");
const ids = ["a","b"];
function update(id,checked) {
  change(prev => {
    const next = {...prev,[id]:checked};
    if(id==="a" && !checked) next.b=false;
    return next;
  });
}
function row(id) {
  return <Checkbox key={id} label={id} checked={done[id]} disabled={id==="b"&&!done.a}
    onChange={checked=>update(id,checked)}/>;
}
`;
function flatten(node: UINode): UINode[] {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}
it.each(modelProtocols)('%s 脚本中的视图通过同步函数更新状态，禁用、级联和授权均生效', async protocol => {
  const source = raw(protocol, tasks, '<Box>{ids.map(row)}</Box>');
  const compiler = new SourceCompiler('list', { protocol, recover: true });
  for (const c of source) expect(compiler.append(c).diagnostic).toBeUndefined();
  expect(compiler.finish().diagnostic).toBeUndefined();
  const program = compileSource(source, 'list', protocol);
  expect(program.regions[0].sites.find(s => s.type === 'Checkbox')?.transaction).toBe(true);
  const runtime = new RuntimeController('list', await createQuickJSEngine());
  async function toggle(id: string, value: boolean) {
    const control = flatten(runtime.getSnapshot().tree!).find(n => n.type === 'Checkbox' && n.props.label === id);
    if (control?.type !== 'Checkbox') throw Error('缺失控件');
    return (await runtime.dispatch({ type: 'check', value, nodeId: control.id, eventId: control.props.onChange }, 1)).status;
  }
  try {
    expect((await runtime.apply(program)).status).toBe('committed');
    expect(await toggle('b', true)).toBe('rejected');
    expect(await toggle('a', true)).toBe('committed');
    expect(await toggle('b', true)).toBe('committed');
    expect(runtime.getSnapshot().state.done).toEqual({ a: true, b: true });
    expect(await toggle('a', false)).toBe('committed');
    expect(runtime.getSnapshot().state).toEqual({ done: { a: false, b: false }, note: '' });
  } finally {
    runtime.dispose();
  }
});

it('后续内容到达时沿用已操作的状态、控件身份和事件授权', async () => {
  const stream = new SourceCompiler('live', { protocol: 'cfg', recover: true });
  const initial = stream.append(raw('cfg', tasks, '<Box>{ids.map(row)}</Box>')).snapshot!;
  const runtime = new RuntimeController('live', await createQuickJSEngine());
  const rows = () => flatten(runtime.getSnapshot().tree!).filter(node => node.type === 'Checkbox');
  try {
    expect((await runtime.apply(initial)).status).toBe('committed');
    const [a, b] = rows();
    const event = { type: 'check' as const, value: true, nodeId: a.id, eventId: a.props.onChange };
    expect((await runtime.dispatch(event, initial.version)).status).toBe('committed');
    const updated = stream.append('@@jsx\n<Value value={Number(done.a)}/>\n@@end\n').snapshot!;
    expect((await runtime.apply(updated)).status).toBe('committed');
    expect(rows().map(row => row.id)).toEqual([a.id, b.id]);
    expect(rows()[0].props.checked).toBe(true);
    expect(flatten(runtime.getSnapshot().tree!).find(node => node.type === 'Value')?.props.value).toBe(1);
    expect((await runtime.dispatch({ ...event, value: false }, updated.version)).status).toBe('committed');
    expect(rows()[1].props.disabled).toBe(true);
  } finally {
    runtime.dispose();
  }
});

const initial = 'const [n,write] = useState(2); const [other,setOther]=useState(0);';
it('跨块与前向引用按事件传播，具名回调执行自身计算', async () => {
  const text = ['@@js', initial, 'function apply(v){ write(v+1); }', '@@end', '@@js',
    'const twice=v=>forward(2*v); function forward(v){ apply(v); }',
    'function reset(){ write(0); setOther(1); }', '@@end', '@@jsx',
    '<Box><Slider label="数量" value={n} onChange={twice}/><Button onClick={reset} label="清零"/></Box>', '@@end', ''].join('\n');
  const p = compileSource(text, 'x', 'cfg');
  expect(p.bindings.map(b => b.action?.transaction)).toEqual([true, true]);
  const r = new RuntimeController('x', await createQuickJSEngine());
  try {
    expect((await r.apply(p)).status).toBe('committed');
    const [{ nodeId, eventId }, button] = p.bindings;
    expect((await r.dispatch({ type: 'change', value: 3, nodeId, eventId }, 1)).status).toBe('committed');
    expect(r.getSnapshot().state).toEqual({ n: 7, other: 0 });
    expect((await r.dispatch({ type: 'click', nodeId: button.nodeId, eventId: button.eventId }, 1)).status).toBe('committed');
    expect(r.getSnapshot().state).toEqual({ n: 0, other: 1 });
  } finally {
    r.dispose();
  }
});

it.each(modelProtocols)('%s 按实际执行验证等价回调、读值、闭包与预计算列表', async protocol => {
  const js = initial + [
    'function first(v){ if(v)second(v-1); }function second(v){write(v);first(v);}',
    'const methods={save:v=>write(v)}; const alias=methods.save;',
    'function wrap(f){return v=>f(v)}',
    'function row(v){return <Value key={v} value={v}/>;} const rows=[1,2].map(row);',
  ].join('\n');
  for (const [handler, expected] of [
    ['alias', 4], ['methods.save', 4], ['wrap(write)', 4], ['first', 0],
    ['v=>{const first=x=>x;first(v)}', 2],
  ]) {
    const text = raw(protocol, js, '<Box>{rows}<Slider label="数量" value={n} onChange={' + handler + '}/></Box>');
    const p = compileSource(text, 'x', protocol);
    const r = new RuntimeController('x', await createQuickJSEngine());
    try {
      expect((await r.apply(p)).status).toBe('committed');
      expect(flatten(r.getSnapshot().tree!).filter(node => node.type === 'Value')).toHaveLength(2);
      const [{ nodeId, eventId }] = p.bindings;
      expect((await r.dispatch({ type: 'change', value: 4, nodeId, eventId }, 1)).status).toBe('committed');
      expect(r.getSnapshot().state).toEqual({ n: expected, other: 0 });
    } finally { r.dispose(); }
  }
  for (const read of ['n', 'n+0', 'n+other*0']) {
    const cb = 'v=>{ write(x=>x+1); write(x=>x+1); setOther(v) }';
    const jsx = '<Slider label="数量" value={' + read + '} onChange={' + cb + '}/>';
    expect(await observedWrites(compileSource(raw(protocol, initial, jsx), 'x', protocol), 8)).toEqual({ n: 4, other: 8 });
  }
});

it.each([
  ['save(2);', '<Box/>'],
  ['function wrap(){save(2)} wrap();', '<Box/>'],
  ['try { save(2) } catch {}', '<Box/>'],
  ['const bad=[1].map(save);', '<Box/>'],
  ['', '<Text content={String(save(1))}/>'],
])('拒绝在普通计算和渲染阶段激活写入 %#', async (script, jsx) => {
  const p = compileSource(raw('cfg', initial + 'function save(v){ write(v) }' + script, jsx), 'x', 'cfg');
  const r = new RuntimeController('x', await createQuickJSEngine());
  try {
    expect((await r.apply(p)).status).toBe('rejected');
    expect(r.getSnapshot().tree).toBeNull();
  } finally { r.dispose(); }
});

it('同一事件连续更新遇到非法写入时原子回滚，捕获异常也不能提交部分变更', async () => {
  const js = initial + 'function update(v){ write(n=>n+1);write(n=>n+1);try{setOther(v===4?"bad":v)}catch{} }';
  const program = compileSource(raw('cfg', js, '<Slider label="数量" value={n} onChange={update}/>'), 'rollback', 'cfg');
  const runtime = new RuntimeController('rollback', await createQuickJSEngine());
  try {
    expect((await runtime.apply(program)).status).toBe('committed');
    const [{ nodeId, eventId }] = program.bindings;
    const send = (value: number) => runtime.dispatch({ type: 'change', value, nodeId, eventId }, 1);
    expect((await send(4)).status).toBe('rejected');
    expect(runtime.getSnapshot().state).toEqual({ n: 2, other: 0 });
    expect((await send(5)).status).toBe('committed');
    expect(runtime.getSnapshot().state).toEqual({ n: 4, other: 5 });
  } finally { runtime.dispose(); }
});
