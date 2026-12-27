import { expect, it } from 'vitest';
import { compileSource } from '../../compiler/src';
import { RuntimeController } from './controller';
import { createQuickJSEngine } from './quickjs';
import { readPackedOutputs, readStateSnapshot } from './output-values';
import { evaluateOutputs } from './materialize';

it('压缩传输和普通对象路径计算结果一致，保留负零和深层写入', async () => {
  const engine = await createQuickJSEngine();
  const plain = { evaluate: engine.evaluate, dispose: engine.dispose };
  try {
    const code = 'return { data: state.rows.map(row => ({ ...row, values: [-0, state.n] })) };';
    const state = { rows: [{ title: '预算' }], n: 2 };
    const packed = await evaluateOutputs(engine, code, state, ['data'], { data: 'data' });
    expect(packed).toStrictEqual(await evaluateOutputs(plain, code, state, ['data'], { data: 'data' }));
    expect(packed).toMatchObject({ ok: true, outputs: { data: [{ title: '预算', values: [-0, 2] }] } });
    for (const text of ['null', 'invalid', '{"data":{"constructor":1}}', '{"data":1,"x":0}', '{"data":1e999}',
      JSON.stringify({data: new Array(4096).fill(0)}), JSON.stringify({data:'汉'.repeat(22000)})]) {
      expect(readPackedOutputs(text, ['data'], {data:'data'}).ok).toBe(false);
    }
    expect(readPackedOutputs('{"data":[]}', ['data']).ok).toBe(false);
  } finally { engine.dispose(); }
});

it('已识别为记录的对象变异后仍检查描述符、原型和预算', () => {
  const row = { name: '初始' };
  const state = { rows: [row] };
  expect(readStateSnapshot(state)).toBeDefined();
  row.name = '超'.repeat(24000);
  expect(readStateSnapshot(state)).toBeUndefined();
  Object.defineProperty(row, 'name', { get() { throw Error('不得读取'); } });
  expect(readStateSnapshot(state)).toBeUndefined();
  Object.setPrototypeOf(state, []);
  expect(readStateSnapshot(state)).toBeUndefined();
});

it('只复用验证通过且同键、同类型、同内容的子树，非法候选不改变引用', async () => {
  const program = compileSource(`@@js
const [rows,setRows]=useState([{id:"a",name:"甲"},{id:"b",name:"乙"}]);
@@end
@@jsx
<Box>{rows.map(r=><Row key={r.id}><Text content={r.name}/></Row>)}</Box>
@@end
`, 'reuse', 'cfg');
  const controller = new RuntimeController('reuse', await createQuickJSEngine());
  const nodes = () => controller.getSnapshot().tree!.children![0].children!;
  try {
    expect(await controller.apply(program)).toEqual({status:'committed'});
    const [a,b] = nodes();
    expect(await controller.setState('rows', [{id:'b',name:'乙'},{id:'a',name:'改'}])).toEqual({status:'committed'});
    expect(nodes()[0]).toBe(b);
    expect(nodes()[1]).not.toBe(a);
    expect(a.children![0].props).toMatchObject({content:'甲'});
    expect(nodes()[1].children![0].props).toMatchObject({content:'改'});
    const committed = controller.getSnapshot().tree;
    expect(await controller.setState('rows', [{id:'b',name:'乙'},{id:'b',name:'改'}])).toMatchObject({status:'rejected'});
    expect(controller.getSnapshot().tree).toBe(committed);
    expect(await controller.apply({...program,version:2})).toEqual({status:'committed'});
    expect(controller.getSnapshot().tree).toBe(committed);
  } finally { controller.dispose(); }
});
