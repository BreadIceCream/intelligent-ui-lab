import { describe, expect, it } from 'vitest';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { compileSource, makeModelRecord, SourceCompiler } from './index';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';

type Block = { js: string } | { jsx: string };
const labels = '["数量 📚","单价","预算"]';
const before = 'const [tab,setTab]=useState("price"); const [note,setNote]=useState("不可传输的备注");';
const reset = '<Button label="重置" onClick={()=>setTab("price")}/>';
function choose(type: string, options = labels) {
  const props = 'label="分析选项" value={tab} onChange={setTab} options={' + options + '}';
  return type === 'Tabs' ? '<Tabs ' + props + '><Text>第一</Text><Text>第二</Text><Text>第三</Text></Tabs>' : '<' + type + ' ' + props + '/>';
}
function encode(protocol: ModelProtocol, entries: Block[], final = true) {
  if (protocol === 'json') return ('{"blocks":[' + entries.map(e => JSON.stringify(e)).join(',') + (final ? ']}' : ''))
    .replace('单价', '\\u5355\\u4ef7');
  return entries.map(block => {
    const js = 'js' in block;
    const body = 'js' in block ? block.js : block.jsx;
    if (protocol === 'cfg') return (js ? '@@js' : '@@jsx') + '\n' + body + '\n@@end\n';
    return js ? '```js live\r\n' + body + '\r\n```\r\n' : body + '\r\n';
  }).join('');
}

describe.each(modelProtocols)('%s 单选标识关联', protocol => {
  it.each(['Tabs', 'RadioGroup', 'Select', 'SegmentedControl'])('只改 %s 的静态选项并保留原重置操作', async type => {
    const blocks = [{ js: before }, { jsx: choose(type) }];
    const raw = encode(protocol, [...blocks, { jsx: reset }]);
    const compiler = new SourceCompiler('options', { protocol, recover: true });
    compiler.append(encode(protocol, blocks, false));
    expect(compiler.repairTargets(false)).toEqual([]);
    expect(compiler.repairPlan(false).skipped.map(s => s.reason)).toEqual(['waiting']);
    expect(() => compileSource(raw, 'options', protocol)).toThrow(/必须与一个选项匹配/);
    compiler.replace(raw, true);
    const plan = compiler.repairPlan(true);
    expect(plan.skipped).toEqual([]);
    expect(plan.targets).toHaveLength(1);
    const target = plan.targets[0];
    expect(target.input).toMatchObject({ kind: 'option', source: 'price', available: ['数量 📚', '单价', '预算'], required: [] });
    expect(JSON.stringify(target.input)).not.toMatch(/不可传输|setTab|第二|分析选项|重置/);
    for (const bad of ['0', 'price', '不存在', ' 单价', 'setTab("单价")']) expect(makeModelRecord(target, bad, protocol)).toBeUndefined();
    const record = makeModelRecord(target, '单价', protocol)!;
    expect(record.code).toBe('model.option');
    const original = raw.slice(record.start, record.end);
    expect(protocol === 'json' ? JSON.parse('"' + original + '"') : original).toBe(labels);
    const effective = applyRepairRecords(raw, [record]);
    const program = compileSource(effective, 'options', protocol);
    expect(program.states.tab).toBe('price');
    const options = [{ label: '数量 📚', value: '数量 📚' }, { label: '单价', value: 'price' }, { label: '预算', value: '预算' }];
    const runtime = new RuntimeController('options', await createQuickJSEngine());
    try {
      expect((await runtime.apply(program)).status).toBe('committed');
      expect(runtime.getSnapshot().tree?.children?.[0].props).toMatchObject({ value: 'price', options });
      const [control, button] = program.bindings;
      expect((await runtime.dispatch({ type: 'select', eventId: control.eventId, nodeId: control.nodeId, value: '预算' }, 1)).status).toBe('committed');
      expect(runtime.getSnapshot().state.tab).toBe('预算');
      expect((await runtime.dispatch({ type: 'click', eventId: button.eventId, nodeId: button.nodeId }, 1)).status).toBe('committed');
      expect(runtime.getSnapshot().state.tab).toBe('price');
    } finally { runtime.dispose(); }
  });
});

it.each([
  ['字符串状态参与其他业务计算', before + ' const fee = tab==="price" ? 2 : 3;', choose('Select'), reset],
  ['另一控件共用绑定', before, choose('Select'), choose('RadioGroup')],
  ['动态选项', before + ' const opts = ["A","B"];', choose('Select', 'opts'), reset],
  ['显式值映射', before, choose('Select', '[{label:"A",value:"a"},{label:"B",value:"b"}]'), reset],
  ['含注释的选项', before, choose('Select', '["A",/* 不可删除 */"B"]'), reset],
  ['选项重复', before, choose('Select', '["A","A"]'), reset],
  ['重置有另一种标识', before, choose('Select'), reset.replace('price', 'other')],
  ['回调间接切换', before, choose('Select').replace('{setTab}', '{x=>setTab(x)}'), reset],
  ['状态包含自由文本', before.replace('price', '不应被发送的原始信息'), choose('Select'), reset],
  ['标识已被正确使用', before.replace('price', '单价'), choose('Select'), ''],
])('不为%s猜测编辑', (_, js, control, later) => {
  const compiler = new SourceCompiler('skip', { protocol: 'cfg', recover: true });
  compiler.replace(encode('cfg', [{ js }, { jsx: control }, ...(later ? [{ jsx: later }] : [])]), true);
  expect(compiler.repairTargets(true)).toEqual([]);
});
