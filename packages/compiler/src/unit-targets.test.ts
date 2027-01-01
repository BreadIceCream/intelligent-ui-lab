import { observedWrites } from './observe-test-action';
import { applyRepairRecords, componentMetadata, componentTypes, modelProtocols, type ModelProtocol, type RepairRecord } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { compileSource, makeModelRecord, SourceCompiler, inspectPlan } from './index';
import { makeUnitRepair, reviewUnitRepair, type RepairTarget } from './repair-targets';
import { inspectUnit } from './unit-contract';
import { readUnitJsx } from './unit-syntax';

type Block = { js: string } | { jsx: string } | { md: string };
type Unit = Extract<RepairTarget, { kind: 'unit' }>;

function block(protocol: ModelProtocol, value: Block): string {
  if (protocol === 'json') return JSON.stringify(value);
  const [[kind, content]] = Object.entries(value);
  if (protocol === 'cfg') return `@@${kind}\n${content}\n@@end\n`;
  return kind === 'js' ? `\x60\x60\x60js live\n${content}\n\x60\x60\x60\n` : content + '\n';
}

function source(protocol: ModelProtocol, ...blocks: Block[]) {
  const text = blocks.map(value => block(protocol, value));
  return protocol === 'json' ? `{"blocks":[${text.join(',')}]}` : text.join('');
}

function inspect(protocol: ModelProtocol, raw: string, final = false) {
  const compiler = new SourceCompiler('unit-test', { recover: true, protocol });
  compiler.replace(raw, final);
  return compiler;
}

function find(protocol: ModelProtocol, raw: string, final = false): Unit {
  const target = inspect(protocol, raw, final).repairTargets(final).find(target => target.kind === 'unit');
  expect(target, raw).toBeDefined();
  return target!;
}

function apply(raw: string, record: RepairRecord, protocol: ModelProtocol): string {
  const { setup } = record;
  if (!setup) return applyRepairRecords(raw, [record]);
  const text = block(protocol, { js: setup.text }) + (protocol === 'json' ? ',' : '');
  return applyRepairRecords(raw, [{ ...record, setup: { ...setup, text } }]);
}

describe.each(modelProtocols)('%s 通用单元授权', protocol => {
  it.each(['save', 'v => save(v)'])('修复标签属性时保留已验证的同步事件 %s', handler => {
    const js = 'const [n,write]=useState(0); function save(v){write(v+1)}';
    const jsx = '<Slider caption="数量" value={n} onChange={' + handler + '}/>';
    const target = find(protocol, source(protocol, { js }, { jsx }), true);
    const repaired = jsx.replace('caption', 'label');
    expect(makeUnitRepair(target, repaired, null, protocol)).toBeDefined();
    expect(makeUnitRepair(target, repaired.replace(handler, 'v => save(0)'), null, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, repaired.replace(handler, 'write'), null, protocol)).toBeUndefined();
  });

  it('重组嵌套叶节点并保留原提示与图标', () => {
    const original = '<Tooltip label="报名 📌" content="仅登记当天到场人员"><Icon name="info" label="说明图标" /></Tooltip>';
    const raw = source(protocol, { md: '开始 🚀' }, { jsx: '<Box>' + original + '<Text content="独立后文" /></Box>' });
    const target = find(protocol, raw);
    expect(target.input.source).toBe(original);
    expect(target.input.scope).toMatchObject({ language: 'jsx', components: ['Tooltip', 'Icon', 'Box'], canDeclare: false });
    expect(target.reserved).toEqual({ nodes: 2, events: 0 });
    expect(target.input.scope?.requiredLeaves).toEqual({ Tooltip: 1, Icon: 1 });
    const repaired = '<Box><Tooltip label="报名 📌" content="仅登记当天到场人员" /><Icon name="info" label="说明图标" /></Box>';
    const result = makeUnitRepair(target, repaired, null, protocol)!;
    expect(result.record).toMatchObject({ code: 'model.jsx', start: target.start, end: target.end });
    expect(inspectPlan(compileSource(apply(raw, result.record, protocol), 'unit-test', protocol)).root.children?.at(-1)?.children)
      .toMatchObject([{ children: [{ type: 'Tooltip' }, { type: 'Icon' }] }, { type: 'Text', props: { content: '独立后文' } }]);
    for (const bad of [
      '<Box />', '<Box><Text content="报名 📌" /><Text content="仅登记当天到场人员" /><Icon name="info" /></Box>',
      repaired + '<Text content="越界" />', repaired.replace('</Box>', '<Link label="新链接" href="https://example.com" /></Box>'),
    ]) expect(makeUnitRepair(target, bad, null, protocol), bad).toBeUndefined();
  });

  it('仅允许独立状态与受控绑定同时生效', async () => {
    const raw = source(protocol,
      { js: 'const [group, setGroup] = useState("隔离组"); const [other, setOther] = useState(7);' },
      { jsx: '<Box><Input label="现场负责人" value="待填写" onChange={() => setGroup(group)} /></Box>' },
      { jsx: '<Text content={group} />' },
    );
    const target = find(protocol, raw);
    const setup = 'const [name, setName] = useState("待填写");';
    const replacement = '<Input label="现场负责人" value={name} onChange={value => setName(value)} />';
    expect(target.input.available).toEqual(['group']);
    expect(target.input.required).toEqual([]);
    expect(target.input.scope).toMatchObject({ canDeclare: true, states: [{ name: 'group', setter: 'setGroup', type: 'string' }] });
    const result = makeUnitRepair(target, replacement, setup, protocol)!;
    expect(result.states).toEqual(['name']);
    expect(result.record.setup).toMatchObject({ at: target.setupAt, text: setup });
    const program = compileSource(apply(raw, result.record, protocol), 'unit-test', protocol);
    expect(program.states).toEqual({ group: '隔离组', other: 7, name: '待填写' });
    expect(await observedWrites(program, '负责人')).toEqual({ name: '负责人' });

    expect(makeUnitRepair(target, replacement, null, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, '<Text content="现场负责人" />', setup, protocol)).toBeUndefined();
    expect(makeUnitRepair(target, '<Input label="现场负责人" value={group} onChange={setGroup} />', null, protocol)).toBeUndefined();
    for (const badSetup of [
      setup + ' const unused = 42;', setup + ' const [unused, setUnused] = useState(0);',
      setup + ' const [other, setMore] = useState(0);', setup.replace('"待填写"', 'String("待填写")'),
    ]) expect(makeUnitRepair(target, replacement, badSetup, protocol), badSetup).toBeUndefined();
    expect(makeUnitRepair(target, replacement.replace('setName(value)', '{ setName(value); setGroup(value); }'), setup, protocol))
      .toBeUndefined();
  });

  it('保留独立 const 的名称和依赖并支持嵌套原生语法修复', () => {
    const setup = { js: 'const scale = 2;' };
    const replacement = 'const subtotal = Object.is(Math.cbrt(scale ** 3), 2) ? scale * 4 : scale * 3;';
    const raw = source(protocol, setup, { js: 'const subtotal = Math.cbrt(scale ** );' }, { jsx: '<Value value={subtotal} />' });
    const target = find(protocol, raw, true);
    expect(target.input.scope).toMatchObject({ language: 'js', canDeclare: false, components: [] });
    expect(target.input.required).toEqual(['scale']);
    const result = makeUnitRepair(target, replacement, null, protocol)!;
    expect(result.record.code).toBe('model.js');
    expect(() => compileSource(apply(raw, result.record, protocol), 'unit-test', protocol)).not.toThrow();
    for (const bad of [
      'const subtotal = 0;', 'const renamed = scale * 4;', replacement + ' const extra = true;',
      'const subtotal = fetch(scale);', 'const subtotal = (globalThis.foo = scale);',
    ]) expect(makeUnitRepair(target, bad, null, protocol), bad).toBeUndefined();
    expect(reviewUnitRepair(target, 'const subtotal = (', null, protocol)).toHaveProperty('feedback');
    expect(reviewUnitRepair(target, 'const subtotal = fetch(scale);', null, protocol)).toEqual({});
  });

  it('缺名可单独定位时保留原声明名和条件分支', () => {
    const broken = 'const subtotal = scale > missing ? scale * 4 : scale * 3;';
    const raw = source(protocol, { js: 'const scale = 2;' }, { js: broken }, { jsx: '<Value value={subtotal} />' });
    const [target] = inspect(protocol, raw, true).repairTargets(true);
    expect(target.input).toMatchObject({ kind: 'reference', source: 'missing', available: ['scale'], allowLiteral: true });
    const result = makeModelRecord(target, '1', protocol)!;
    expect(result.code).toBe('model.reference');
    const effective = applyRepairRecords(raw, [result]);
    expect(effective).toContain('const subtotal = scale > 1 ? scale * 4 : scale * 3;');
    expect(() => compileSource(effective, 'unit-test', protocol)).not.toThrow();
    expect(makeModelRecord(target, 'const subtotal = scale * 4;', protocol)).toBeUndefined();
    expect(makeModelRecord(target, 'Object.is(Math.cbrt(scale ** 3), 2)', protocol)).toBeUndefined();
  });
});

it('所有叶节点默认受保护，只有显式允许且没有内容或绑定的静态装饰可以合并', () => {
  const env = { names: new Set(['size']), states: new Map(), scalars: new Set(['size']) };
  for (const type of componentTypes) {
    const { container, allowDecorative } = componentMetadata[type];
    if (container) continue;
    const tree = readUnitJsx(`<Box><${type} /></Box>`)!;
    const inspected = inspectUnit(tree, env, true);
    expect(inspected?.preserved.has(type), type).toBe(!allowDecorative);
  }
  for (const attr of ['label="说明"', 'size={size}']) {
    const tree = readUnitJsx(`<Box><Icon name="info" ${attr} /></Box>`)!;
    expect(inspectUnit(tree, env, true)?.preserved.get('Icon')).toBe(1);
  }
});

it('重组不能丢失同类型组件承载的替代文本、姓名或代码', () => {
  const env = { names: new Set<string>(), states: new Map(), scalars: new Set<string>() };
  const tree = readUnitJsx('<Box><Image alt="树木"/><Avatar name="明"/><CodeBlock code="123"/></Box>')!;
  expect(inspectUnit(tree, env, true)?.text).toEqual(new Set(['树木', '明', '123']));
});

it('必要叶节点的最低数量来自复核事实，不依赖组件组合或报错文字', () => {
  const body = '<Value value={12}><Text content="价格"/><Text content="元"/></Value>';
  const target = find('cfg', source('cfg', { jsx: body }));
  expect(target.input.scope?.requiredLeaves).toEqual({ Value: 1, Text: 2 });
  const valid = '<Box><Value value={12}/><Text content="价格"/><Text content="元"/></Box>';
  expect(makeUnitRepair(target, valid, null, 'cfg')).toBeDefined();
  expect(makeUnitRepair(target, valid.replace('<Text content="元"/>', ''), null, 'cfg')).toBeUndefined();
  const repeated = find('cfg', source('cfg', { jsx: body.replace('价格', '元') }));
  expect(makeUnitRepair(repeated, valid.replace('<Text content="价格"/>', ''), null, 'cfg')).toBeUndefined();
});

it('允许移除无可访问内容、绑定或操作的非法装饰项', () => {
  const repaired = '<Tooltip label="说明" content="计算依据" />';
  const raw = source('cfg', { jsx: repaired.replace(' />', '><Icon name="info" /></Tooltip>') });
  expect(find('cfg', raw).input.scope?.requiredLeaves).toEqual({ Tooltip: 1 });
  expect(makeUnitRepair(find('cfg', raw), repaired, null, 'cfg')).toBeDefined();
});

it('未登记元素可恢复，但不能用空容器消除错误', () => {
  const raw = source('cfg', { jsx: '<Readout content="公开数据" />' });
  const target = find('cfg', raw);
  expect(makeUnitRepair(target, '<Text content="公开数据" />', null, 'cfg')).toBeDefined();
  expect(makeUnitRepair(target, '<Box />', null, 'cfg')).toBeUndefined();
  const empty = find('cfg', source('cfg', { jsx: '<Unknown />' }));
  expect(makeUnitRepair(empty, '<Box />', null, 'cfg')).toBeUndefined();
});

it('保留已确定的声明字段和同行语句边界', () => {
  const raw = source('cfg',
    { js: 'const base = 2; const pricing = {total: base > missing ? base * 2 : base, unit: "元"}; const ending = 3;' },
    { jsx: '<Text content={pricing.unit + (pricing.total + ending)} />' });
  const [target] = inspect('cfg', raw, true).repairTargets(true);
  const result = makeModelRecord(target, '0', 'cfg')!;
  const repaired = applyRepairRecords(raw, [result]);
  expect(repaired).toContain('const pricing = {total: base > 0 ? base * 2 : base, unit: "元"}; const ending = 3;');
  expect(() => compileSource(repaired, 'unit-test', 'cfg')).not.toThrow();
  expect(makeModelRecord(target, 'const pricing = {amount: base + 3, unit: "元"};', 'cfg')).toBeUndefined();
  expect(makeModelRecord(target, 'const pricing = base + 3;', 'cfg')).toBeUndefined();
});

it('拒绝同名块级绑定和可辨识的坏声明，并允许复用原有明确写入', () => {
  const raw = source('cfg',
    { js: 'if (true) { var name = "已使用"; } const [count, setCount] = useState(2);' },
    { js: 'const proposed = 2 **;' },
    { jsx: '<Input label="姓名" value="待填写" onChange={() => setCount(count)} />' });
  const target = inspect('cfg', raw).repairTargets(false).find(target => target.kind === 'unit' && target.setupAt !== undefined);
  expect(target).toBeDefined();
  for (const name of ['name', 'proposed']) {
    const replacement = `<Input label="姓名" value={${name}} onChange={setName} />`;
    expect(makeUnitRepair(target as Unit, replacement, `const [${name}, setName] = useState("");`, 'cfg')).toBeUndefined();
  }

  const original = '<Stepper label="数量" value={count} onChange={setCount(2)} />';
  const stepperRaw = source('cfg', { js: 'const [count, setCount] = useState(2);' }, { jsx: original });
  const stepper = find('cfg', stepperRaw, true);
  expect(makeUnitRepair(stepper, original.replace('setCount(2)', 'setCount'), null, 'cfg')).toBeDefined();
});

it('只为可定位的坏 JSX 块分配范围，不猜测未闭合元素', () => {
  const raw = source('cfg', { jsx: '<Text content={}/>' }, { jsx: '<Text content="独立" />' });
  const target = find('cfg', raw);
  expect(target.reserved).toEqual({ nodes: 0, events: 0 });
  expect(makeUnitRepair(target, '<Text content="待核对" />', null, 'cfg')).toBeDefined();
  for (const unfinished of [
    '@@jsx\n<Text content={}/>',
    source('cfg', { jsx: '<Box><Text content="未闭合" />' }),
    '<Box>\n<Tooltip label="提示" content="内容"><Icon name="info" /></Tooltip>\n',
  ]) {
    const protocol = unfinished.startsWith('<') ? 'legacy' : 'cfg';
    expect(inspect(protocol, unfinished).repairTargets(false)).toEqual([]);
  }
});

it('拒绝替换已有事件的逻辑', () => {
  const protocol = 'cfg';
  const script = 'const data = {count: 1}; const [count, setCount] = useState(1);';
  const jsx = '<Stepper label="数量" value={count} onChange={setCount} max={true} />';
  const raw = source(protocol, { js: script }, { jsx });
  const target = find(protocol, raw, true);
  expect(makeUnitRepair(target, jsx.replace('max={true}', 'max={10}'), null, protocol)).toBeDefined();
  expect(makeUnitRepair(target, jsx.replace('max={true}', 'max={10}').replace('{setCount}', '{() => setCount(count)}'), null, protocol))
    .toBeUndefined();
});

it('只授权原位读取，下游对象写入继续参加隔离复核', () => {
  const protocol = 'cfg';
  const calculation = 'const subtotal = (data.count + count) * unknown;';
  const readOnly = 'const data = {count: 1}; const count = 1;';
  const calculationRaw = source(protocol, { js: readOnly }, { js: calculation }, { jsx: '<Value value={subtotal} />' });
  const [calculationTarget] = inspect(protocol, calculationRaw, true).repairTargets(true);
  expect(calculationTarget.input).toMatchObject({ kind: 'reference', source: 'unknown' });
  expect(makeModelRecord(calculationTarget, 'count', protocol)).toMatchObject({ replacement: 'count' });
  for (const replacement of [
    'const subtotal = Object.assign(data, {count}).count;',
    'const subtotal = (() => { const alias = data; alias.count = count; return data.count; })();',
    'const subtotal = (() => { const alias = {data}; return Object.freeze(alias.data).count + count; })();',
    'const subtotal = Object.getOwnPropertyDescriptor(Object, "constructor").value(count) + data.count;',
    'const subtotal = Math["ran" + "dom"]() + data.count + count;',
  ]) expect(makeModelRecord(calculationTarget, replacement, protocol), replacement).toBeUndefined();

  const effect = 'const changed = (() => { data.count = subtotal; return data.count; })();';
  const affected = inspect(protocol, source(protocol, { js: readOnly + calculation + effect }), true);
  expect(affected.suspendedStates).toBeDefined();
  expect(affected.issues).toMatchObject([{ kind: 'missing' }, { kind: 'blocked', provides: ['changed'] }]);
  expect(affected.repairTargets(true).map(target => target.input.source)).toEqual(['unknown']);
});

it('不能用条件隐藏、禁用或增加能力的包装来绕过试算', () => {
  const broken = '<Stepper label="份数" value={3} onChange={()=>setN(n)} />';
  const target = find('cfg', source('cfg', { js: 'const [n,setN] = useState(7);' }, { jsx: broken }));
  const valid = '<Stepper label="份数" value={qty} onChange={setQty}/>';
  const setup = 'const [qty,setQty] = useState(3);';
  expect(makeUnitRepair(target, valid, setup, 'cfg')).toBeDefined();
  for (const invalid of [
    '<Show when={false}>' + valid + '</Show>',
    valid.replace('/>', ' disabled/>'),
    valid.replace('/>', ' disabled={true}/>'),
    '<Box><Link href="https://example.org" label="跳转" />' + valid + '</Box>',
  ]) expect(makeUnitRepair(target, invalid, setup, 'cfg'), invalid).toBeUndefined();
});

it('常量与原有直接 setter 的初值吻合时可恢复该绑定，不改变已有写权限', () => {
  const script = 'const [count,setCount]=useState(3);const [other,setOther]=useState(3);';
  const broken = '<Stepper label="份数" value={3} onChange={setCount}/>';
  const target = find('cfg', source('cfg', { js: script }, { jsx: broken }));
  const proposed = broken.replace('{3}', '{count}');
  expect(makeUnitRepair(target, proposed, null, 'cfg')).toBeDefined();
  expect(target.input.scope?.canDeclare).toBe(false);
  expect(makeUnitRepair(target, proposed.replace('count}', 'other}').replace('setCount}', 'setOther}'), null, 'cfg')).toBeUndefined();
  expect(makeUnitRepair(target, proposed.replace('setCount}', '() => setCount(count + 1)}'), null, 'cfg')).toBeUndefined();
});

it.each(modelProtocols)('%s JSX 的声明稍后到达时复用完整可见作用域，不把其他状态发送给模型', protocol => {
  const view = '<Tooltip label="费用" content={hint}><Icon name="info"/></Tooltip>';
  const prefix = source(protocol, { jsx: view });
  const compiler = new SourceCompiler('late', { recover: true, protocol });
  compiler.replace(protocol === 'json' ? prefix.slice(0, -2) : prefix);
  expect(compiler.repairTargets(false)).toHaveLength(0);
  const complete = source(protocol, { jsx: view }, { js: 'const hint="按份数计算"; const secret=123;' });
  compiler.replace(complete, true);
  const [target] = compiler.repairTargets(true);
  expect(target?.input).toMatchObject({ kind: 'unit', available: ['hint'], required: ['hint'] });
  expect(JSON.stringify(target.input)).not.toContain('secret');
  const edit = makeUnitRepair(target as Unit, '<Tooltip label="费用" content={hint}/>', null, protocol);
  expect(edit).toBeDefined();
  expect(() => compileSource(apply(complete, edit!.record, protocol), 'late', protocol)).not.toThrow();
});
