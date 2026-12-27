import { expect, it } from 'vitest';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

const js = 'const [rows,setRows] = useState([{id:1}]);';
const jsx = `<Box>
  <Button label="重置😀" icon="previously-unregistered" onClick={()=>setRows([{id:1}])}/>
  {rows.map(row => {
    return <Card key={row.id}>
      {row.id > 0 && <Button label="删除" icon="arrow-up" onClick={()=>setRows([])}/>}
    </Card>
  })}
</Box>`;

function encode(protocol: ModelProtocol, view: string) {
  if (protocol === 'legacy') return '```js live\n' + js + '\n```\n' + view + '\n';
  if (protocol === 'cfg') return '@@js\n' + js + '\n@@end\n@@jsx\n' + view + '\n@@end\n';
  return JSON.stringify({ blocks: [{js}, {jsx:view}] });
}

it.each(modelProtocols)('%s 动态子树与静态按钮共用视觉修复策略和原文位置', async protocol => {
  const raw = encode(protocol, jsx);
  expect(() => compileSource(raw, 'icons', protocol)).toThrow();
  const compiler = new SourceCompiler('icons', { protocol, recover:true });
  const result = compiler.replace(raw, true);
  expect(result.repairs?.map(r=>r.code)).toEqual(['visual.omit', 'visual.omit']);
  const effective = applyRepairRecords(raw, result.repairs!);
  expect(effective).toBe(encode(protocol, jsx.replace('icon="previously-unregistered"', '').replace('icon="arrow-up"', '')));
  expect(compiler.source).toEqual(raw);
  expect(result.snapshot).toEqual(compileSource(effective, 'icons', protocol));
  const runtime = new RuntimeController('icons', await createQuickJSEngine());
  try {
    expect(await runtime.apply(result.snapshot)).toEqual({status:'committed'});
    const remove = runtime.getSnapshot().tree!.children![0].children![1].children![0];
    if (remove.type !== 'Button') throw Error('动态按钮未呈现');
    expect(await runtime.dispatch({type:'click',nodeId:remove.id,eventId:remove.props.onClick},1)).toEqual({status:'committed'});
    expect(runtime.getSnapshot().state.rows).toEqual([]);
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 不能修复动态表达式中的事件越权', protocol => {
  const stream = new SourceCompiler('deny', {protocol,recover:true});
  const result = stream.replace(encode(protocol, jsx.replace('setRows([])', 'fetch("x")')), true);
  expect(stream.hasUnresolvedErrors).toBe(true);
  expect(result.snapshot?.views).toBeUndefined();
  expect(result.snapshot?.bindings).toHaveLength(1);
});
