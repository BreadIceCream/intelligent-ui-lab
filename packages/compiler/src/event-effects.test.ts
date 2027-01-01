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
  expect(program.regions[0].sites.find(s => s.type === 'Checkbox')?.writes).toEqual(['done']);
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
  expect(p.bindings.map(b => b.action?.writes)).toEqual([['n'], ['n', 'other']]);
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

it('递归传播收敛，局部同名函数不获得外部权限', () => {
  const js = initial + 'function first(v){ if(v)second(v-1); }function second(v){write(v);first(v);}';
  const p = compileSource(raw('cfg', js, '<Slider label="数量" value={n} onChange={first}/>'), 'x', 'cfg');
  expect(p.bindings[0].action?.writes).toEqual(['n']);
  expect(() => compileSource(raw('cfg', js, '<Slider label="数量" value={n} onChange={v=>{const first=x=>x;first(v)}}/>'), 'x', 'cfg')).toThrow(/setter/);
});

it.each([
  ['save(2);', '<Box/>'],
  ['function wrap(){save(2)} wrap();', '<Box/>'],
  ['const alias=save;', '<Box/>'],
  ['const bad=[1].map(save);', '<Box/>'],
  ['', '<Text content={String(save(1))}/>'],
  ['', '<Button label="操作" onClick={save}/>'],
  ['', '<Slider label="数量" value={other} onChange={v=>save(v)}/>'],
  ['', '<Box>{[1].map(x=><Slider key={x} label="数量" value={other} onChange={save}/>)}</Box>'],
])('拒绝普通计算、转交与错误控件授权 %#', (script, jsx) => {
  expect(() => compileSource(raw('cfg', initial + 'function save(v){ write(v) }' + script, jsx), 'x', 'cfg')).toThrow();
});
