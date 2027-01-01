import { observedWrites } from './observe-test-action';
import { BlockSourceParser } from '@iui/parser';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { SourceCompiler, compileSource } from './index';
import { findUnitTargets, makeUnitRepair, type RepairTarget } from './repair-targets';

const script = 'const [tax, setTax]=useState(2); const [cost,setCost]=useState(13); const rows=["A","B"];';
const projected = '<Stepper label="展示数量" min={1} max={50} value={tax + 1}';
const bad = projected + ' onChange={amount=>setTax(amount-1, 1)} compactMode/>';
const fixed = projected + ' onChange={amount=>setTax(amount-1)}/>';
function encode(protocol: ModelProtocol, jsx: string, js = script) {
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, { jsx }] });
  if (protocol === 'legacy') return ['```js live', js, '```', jsx, ''].join('\n');
  return ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
}

function requestUnit(targets: readonly RepairTarget[]) {
  expect(targets).toHaveLength(1);
  const [unit] = targets;
  if (unit.kind !== 'unit') throw new Error('应提供局部单元');
  return unit;
}

it('故障的诊断措辞对独立单元及权限没有影响', () => {
  const raw = encode('cfg', bad);
  const items = new BlockSourceParser('cfg', true).read(raw, true);
  const item = items.find(i => i.kind === 'jsx')!;
  const inputs = ['无法分配控件数据', 'unseen-contract-failure-784', ''].map(message => {
    const diagnostic = { stage: 'compile' as const, line: 5, column: 1, message };
    const [candidate] = findUnitTargets(items, [], [{ node: item.node, diagnostic }], raw, 'cfg', true, [], []);
    const { problem, ...auth } = requestUnit(candidate ? [candidate] : []).input;
    expect(problem.trim().length).toBeGreaterThan(0);
    return auth;
  });
  expect(inputs[1]).toEqual(inputs[0]);
  expect(inputs[2]).toEqual(inputs[0]);
});

describe.each(modelProtocols)('%s 独立故障', protocol => {
  function inspect(jsx: string, js = script) {
    const raw = encode(protocol, jsx, js);
    const compiler = new SourceCompiler('policy', { recover: true, protocol });
    const result = compiler.replace(raw, true);
    expect(result.diagnostic).toBeUndefined();
    expect(result.diagnostics).toHaveLength(1);
    return { raw, ...compiler.repairPlan(true) };
  }

  it('原事件尚不符合约定也能修，不能写入相邻控件状态或改动已授权读数', async () => {
    const { raw, targets, skipped } = inspect('<Box>' + bad + '<Value value={cost}/></Box>');
    expect(skipped).toEqual([]);
    const target = requestUnit(targets);
    expect(target.input.source).toBe(bad);
    expect(target.input.scope?.fixedProps).toEqual([{ type: 'Stepper', props: ['value'] }]);
    expect(target.input.required).toEqual(['tax']);
    expect(JSON.stringify(target.input)).not.toContain('cost');
    const edit = makeUnitRepair(target, fixed, null, protocol);
    expect(edit).toBeDefined();
    const program = compileSource(applyRepairRecords(raw, [edit!.record]), 'policy', protocol);
    expect(await observedWrites(program, 8)).toEqual({ tax: 7 });
    for (const invalid of [
      fixed.replace('setTax(amount-1)', '{ setTax(amount-1); setCost(amount); }'),
      fixed.replace('tax + 1', 'cost'), fixed.replace('展示数量', '略'),
      fixed.replace('tax + 1', 'tax * 3'), fixed.replace('/>', ' disabled/>'),
      fixed + '<Button label="额外" onClick={()=>setTax(1)}/>',
    ]) expect(makeUnitRepair(target, invalid, null, protocol), invalid).toBeUndefined();
  });

  it.each(['', 'unknownLayout="compact" '])('只锁定类型兼容的绑定，首个报错属性不影响回调可修性 %s', async prefix => {
    const js = 'const [n,setN]=useState(22);const [other,setOther]=useState(5);';
    const fixed = '<Switch label="启用" checked={n > 20} onChange={v => setN(v ? 22 : 20)}/>';
    expect(await observedWrites(compileSource(encode(protocol, fixed, js), 'policy', protocol), false)).toEqual({ n: 20 });
    for (const read of ['n', 'n > 20']) {
      const invalid = '<Switch ' + prefix + 'label="启用" checked={' + read + '} onChange={setN}/>';
      const target = requestUnit(inspect(invalid, js).targets);
      expect(target.input.required).toEqual(['n']);
      expect(target.input.scope?.states).toEqual([{ name: 'n', setter: 'setN', type: 'number' }]);
      expect(target.input.scope?.fixedProps).toEqual(read === 'n' ? undefined : [{ type: 'Switch', props: ['checked'] }]);
      expect(makeUnitRepair(target, fixed, null, protocol)).toBeDefined();
      expect(makeUnitRepair(target, fixed.replace('setN(', 'setOther('), null, protocol)).toBeUndefined();
      if (read !== 'n') expect(makeUnitRepair(target, fixed.replace('n > 20', 'n < 21'), null, protocol)).toBeUndefined();
    }
  });

  it.each([false, true])('静态和列表内相同的类型冲突都在提交前可修复 dynamic=%s', dynamic => {
    const js = 'const [n,setN]=useState(22);';
    const item = '<Switch ' + (dynamic ? 'key={id} ' : '') + 'label="启用" checked={n} onChange={setN}/>';
    const wrap = (control: string) => '<Box><Text content="界面"/>' +
      (dynamic ? '{[1].map(id=>' + control + ')}' : control) + '</Box>';
    const raw = encode(protocol, wrap(item), js);
    expect(() => compileSource(raw, 'policy', protocol)).toThrow();
    const target = requestUnit(inspect(wrap(item), js).targets);
    expect(target.input.scope?.fixedProps).toBeUndefined();
    const fixed = item.replace('checked={n} onChange={setN}', 'checked={n > 20} onChange={v=>setN(v?22:20)}');
    const edit = makeUnitRepair(target, fixed, null, protocol);
    expect(edit).toBeDefined();
    expect(() => compileSource(applyRepairRecords(raw, [edit!.record]), 'policy', protocol)).not.toThrow();
  });

  it('读值和事件各自核对，其他属性先出错也不能将缺失的读取锁定', () => {
    const control = '<Input label="内容" value={name} onChange={setName}/>';
    const js = 'const [name,setName]=useState("A");';
    for (const extra of ['', ' wrong']) {
      const original = control.replace('<Input', '<Input' + extra).replace('{name}', '{missingName}');
      const target = requestUnit(inspect(original, js).targets);
      expect(target.input.scope?.fixedProps?.[0]?.props ?? []).not.toContain('value');
      expect(makeUnitRepair(target, control, null, protocol)).toBeDefined();
    }
  });

  it('入口只判断事件写入的所有权，保留表达式，候选再验证调用格式', () => {
    const original = '<Stepper label="单位" min={1} max={30} value={tax} onChange={v=>setTax(v, 1)}/>';
    const target = requestUnit(inspect(original).targets);
    expect(target.input.scope?.states).toEqual([{ name: 'tax', setter: 'setTax', type: 'number' }]);
    expect(makeUnitRepair(target, original.replace('setTax(v, 1)', 'setTax(v)'), null, protocol)).toBeDefined();
    expect(makeUnitRepair(target, original, null, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, original.replace('setTax(v, 1)', 'setCost(v)'), null, protocol)).toBeUndefined();
    const multiple = requestUnit(inspect(original.replace('/>', ' unknownLayout="block"/>')).targets);
    expect(makeUnitRepair(multiple, original.replace('setTax(v, 1)', 'setTax(v)'), null, protocol)).toBeDefined();
  });

  it('没有现存映射的控件可申请补齐，但不能据此改写已有状态', () => {
    const missing = '<Select label="区域" value={region} onChange={setRegion}/>';
    const grant = requestUnit(inspect(missing, 'const [region,setRegion]=useState("北");').targets);
    const replacement = missing.replace('/>', ' options={["南","北"]}/>');
    expect(makeUnitRepair(grant, replacement, null, protocol)).toBeDefined();
    expect(makeUnitRepair(grant, replacement, 'const [region,setRegion]=useState("南");', protocol)).toBeUndefined();
  });

  it('提案资格不要求整个元素已经满足属性与读取契约', () => {
    const js = 'const [name,setName]=useState("A"); const list=["A","B"];';
    const control = '<Input label="项目" value={name} onChange={setName}/>';
    for (const element of [
      control.replace('/>', ' size="sm" size="lg"/>'),
      control.replace('/>', ' unregistered="true"/>').replace('name}', 'name /* first */}'),
      control.replace('name}', 'notYetDeclared}'),
    ]) {
      const target = requestUnit(inspect(element, js).targets);
      const edit = makeUnitRepair(target, control, null, protocol);
      expect(edit, element).toBeDefined();
      expect(compileSource(applyRepairRecords(encode(protocol, element, js), [edit!.record]), 'policy', protocol).bindings)
        .toMatchObject([{ state: 'name' }]);
    }
  });

  it('原有集合投影可保留，不能借本次修复改变调用或替换原事件', () => {
    const projected = '<Select label="组" options={list} value={list.includes(name)?name:list[0]} onChange={setName}/>';
    const js = 'const [name,setName]=useState("A"); const list=["A","B"];';
    const target = requestUnit(inspect(projected.replace('/>', ' unregistered/>'), js).targets);
    expect(target.input.scope?.fixedProps).toEqual([{ type: 'Select', props: ['value', 'onChange', 'options'] }]);
    expect(makeUnitRepair(target, projected, null, protocol)).toBeDefined();
    for (const invalid of [projected.replace('includes(name)', 'pop()'), projected.replace('setName}', 'v=>setName("B")}'),
      projected.replace('options={list}', 'options={["A","其他"]}')]) {
      expect(makeUnitRepair(target, invalid, null, protocol)).toBeUndefined();
    }
  });

  it('同类控件按原顺序标出只读字段，不能用空占位锁住待补状态', () => {
    const first = '<Stepper label="税额" min={0} max={90} value={tax} onChange={setTax}/>';
    const last = '<Input label="名称" value="" onChange={()=>setCost(cost)}/>';
    const group = '<Box wrong>' + first + bad + last + '</Box>';
    const target = requestUnit(inspect(group).targets);
    expect(target.input.scope?.fixedProps).toEqual([
      { type: 'Stepper', props: ['value', 'onChange'] },
      { type: 'Stepper', props: ['value'] },
      { type: 'Input', props: [] },
    ]);
    const valid = '<Box>' + first + fixed + '<Input label="名称" value={name} onChange={setName}/></Box>';
    const setup = 'const [name,setName]=useState("");';
    expect(makeUnitRepair(target, valid, setup, protocol)).toBeDefined();
    expect(makeUnitRepair(target, valid.replace('tax + 1', 'Math.round(tax + 1)'), setup, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, valid.replace('onChange={setTax}', 'onChange={v=>setTax(v+1)}'), setup, protocol))
      .toBeUndefined();
  });

  it('动态元素可修且只获词法范围内的读取权限，重排键不可替换', () => {
    const part = '<Text key={item} content={item} unknownTone="custom"/>';
    const { raw, targets, skipped } = inspect('<Box>{rows.map(item=>' + part + ')}</Box>');
    expect(skipped).toEqual([]);
    const target = requestUnit(targets);
    expect(target.input.source).toBe(part);
    expect(target.input.required).toEqual(['item']);
    expect(target.input.available).toEqual(['item']);
    expect(target.input.scope?.states).toEqual([]);
    const replacement = '<Text key={item} content={item}/>';
    const edit = makeUnitRepair(target, replacement, null, protocol);
    expect(edit).toBeDefined();
    expect(compileSource(applyRepairRecords(raw, [edit!.record]), 'policy', protocol).regions).toHaveLength(1);
    for (const invalid of [replacement.replace(' key={item}', ''), replacement.replace('key={item}', 'key="same"'),
      replacement.replace('content={item}', 'content={item+cost}'), replacement + '<Text content="extra"/>']) {
      expect(makeUnitRepair(target, invalid, null, protocol), invalid).toBeUndefined();
    }
  });

  it('缺少事件时允许模型提案，现有只读状态不会获得写权限', () => {
    const target = requestUnit(inspect('<Input label="描述" value={title}/>', 'const [title,setTitle]=useState("标题");').targets);
    expect(target.input.scope?.canDeclare).toBe(true);
    expect(target.input.scope?.states).toEqual([]);
    expect(target.input.required).toEqual(['title']);
    expect(makeUnitRepair(target, '<Input label="描述" value={title} onChange={setTitle}/>', null, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, '<Input label="描述" value={draft.value ?? title} onChange={v=>setDraft({value:v})}/>',
      'const [draft,setDraft]=useState({});', protocol)).toBeDefined();
  });

  it('临时闭合不能变成编辑许可，收齐后重新判定同一根因', () => {
    const c = new SourceCompiler('defer', { recover: true, protocol });
    const full = encode(protocol, '<Box>' + bad + '</Box>');
    const stop = full.lastIndexOf('</Box>');
    const part = full.slice(0, stop);
    c.append(part);
    expect(c.repairPlan(false).targets).toEqual([]);
    c.append(full.slice(stop));
    c.finish();
    expect(requestUnit(c.repairTargets(true)).input.source).toBe(bad);
  });

  it('禁止宿主访问必须能解释，完整但越过预算的片段单独计因', () => {
    const denied = inspect('<Box><Text content={document.title}/></Box>');
    expect(denied.targets).toEqual([]);
    expect(denied.skipped).toMatchObject([{ reason: 'no-safe-edit', blocker: 'authority' }]);
    const large = inspect('<Text content="' + 'x'.repeat(6900) + '" wrong/>');
    expect(large.targets).toEqual([]);
    expect(large.skipped).toMatchObject([{ reason: 'no-safe-edit', blocker: 'limit' }]);
  });
});
