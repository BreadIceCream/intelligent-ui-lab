import { expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol, type UINode } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

const setup = `const [groups, setGroups] = useState([
  { id:"a", rows:[{id:"1", name:"甲", done:false}] },
  { id:"b", rows:[{id:"1", name:"乙", done:false}] }
]);
const [settings, setSettings] = useState({ reversed:false });`;
const editor = `<Box>
  <Button label="反向" onClick={() => setSettings(s=>({...s,reversed:!s.reversed}))}/>
  {(settings.reversed ? [...groups].reverse() : groups).map(g =>
    <Card key={g.id}>
      <Heading content={g.id}/>
      {g.rows.map(r=><Checkbox key={r.id} label={r.name} checked={r.done}
        onChange={v=>setGroups(all=>all.map(x=>x.id!==g.id?x:{...x,rows:x.rows.map(y=>y.id===r.id?{...y,done:v}:y)}))}/>)}
    </Card>
  )}
  <Text content="尾部"/>
  {groups.length===0 && <Text content="暂无"/>}
</Box>`;

function stream(protocol: ModelProtocol) {
  const after = '<Value value={groups.length}/>';
  if (protocol === 'cfg') return ['@@js\n'+setup+'\n@@end\n@@jsx\n'+editor+'\n@@end\n','@@jsx\n'+after+'\n@@end\n'];
  if (protocol === 'legacy') return ['```js live\n'+setup+'\n```\n'+editor+'\n',after+'\n'];
  return ['{"blocks":['+JSON.stringify({js:setup})+','+JSON.stringify({jsx:editor}),','+JSON.stringify({jsx:after})+']}'];
}

function click(node: UINode) {
  if (node.type !== 'Button') throw Error('期望按钮');
  return { type: 'click' as const, nodeId: node.id, eventId: node.props.onClick };
}

it.each(modelProtocols)('%s 嵌套同名行按父级区分，重排、流中输入与删除后事件', async protocol => {
  const [start, end] = stream(protocol);
  const compiler = new SourceCompiler('edit', {protocol, recover:true});
  const runtime = new RuntimeController('edit', await createQuickJSEngine());
  const list = () => runtime.getSnapshot().tree!.children![0].children!;
  try {
    const first = compiler.append(start);
    expect(first.diagnostics ?? first.diagnostic).toBeUndefined();
    expect(await runtime.apply(first.snapshot)).toEqual({status:'committed'});
    const row = list()[1].children![1];
    if (row.type !== 'Checkbox') throw Error('未找到勾选项');
    const event = {type:'check' as const, nodeId:row.id, eventId:row.props.onChange, value:true};
    expect(await runtime.dispatch(click(list()[0]), 1)).toEqual({status:'committed'});
    expect(list()[2].children![1].id).toBe(row.id);
    expect(await runtime.dispatch(event, 1)).toEqual({status:'committed'});
    const last = compiler.append(end);
    expect(await runtime.apply(last.snapshot)).toEqual({status:'committed'});
    expect(list().map(node=>node.type)).toEqual(['Button','Card','Card','Text']);
    expect(list()[1].children![1].props).toMatchObject({label:'乙',checked:false});
    expect(list()[2].children![1]).toMatchObject({id:row.id,props:{label:'甲',checked:true}});
    const current = runtime.getSnapshot();
    expect(await runtime.setState('groups', {})).toMatchObject({status:'rejected'});
    const groups = current.state.groups;
    if (!Array.isArray(groups)) throw Error('期望分组数据');
    expect(await runtime.setState('groups', [groups[0], groups[0]])).toMatchObject({status:'rejected'});
    expect(runtime.getSnapshot().tree).toBe(current.tree);
    expect(runtime.getSnapshot().state).toBe(current.state);
    expect(await runtime.setState('groups', [])).toEqual({status:'committed'});
    expect(list()[2].props).toMatchObject({content:'暂无'});
    expect(await runtime.dispatch(event, current.version)).toMatchObject({status:'rejected'});
    expect(await runtime.setState('groups', groups)).toEqual({status:'committed'});
    expect(await runtime.dispatch(event, current.version)).toMatchObject({status:'rejected'});
    expect(runtime.getSnapshot().state.groups).toEqual(groups);
  } finally {runtime.dispose();}
});

it('数组状态绑定集合字段时仍验证每个元素的形状', async () => {
  const program = compileSource('@@js\nconst [rows,setRows]=useState([["甲"]]);\n@@end\n' +
    '@@jsx\n<Table caption="成员" columns={["姓名"]} rows={rows}/>\n@@end\n','table','cfg');
  const runtime = new RuntimeController('table', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({status:'committed'});
    expect(await runtime.setState('rows', [['乙']])).toEqual({status:'committed'});
    expect(await runtime.setState('rows', [[1]])).toMatchObject({status:'rejected'});
    expect(runtime.getSnapshot().tree?.children?.[0].props).toMatchObject({rows:[['乙']]});
  } finally { runtime.dispose(); }
});

it('未授权模板不能借空列表引入资源、宿主标签或事件', () => {
  for (const element of ['<div key={r.id}/>','<Link key={r.id} href={r.url} label="外部"/>',
    '<Button key={r.id} label="外部" onClick={()=>fetch("x")}/>']) {
    expect(()=>compileSource('@@js\nconst [rows,setRows]=useState([]);\n@@end\n@@jsx\n<Box>{rows.map(r=>'+element+')}</Box>\n@@end\n','invalid','cfg')).toThrow();
  }
});
