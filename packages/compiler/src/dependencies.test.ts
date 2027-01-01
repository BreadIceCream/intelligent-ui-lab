import { BlockSourceParser, parseSource } from '@iui/parser';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { isolateDependencies } from './dependencies';
import { compileSource, makeModelRecord, SourceCompiler, inspectPlan } from './index';

type Block = { kind: 'js' | 'jsx'; content: string };

function source(protocol: ModelProtocol, ...blocks: Block[]): string {
  if (protocol === 'json') return JSON.stringify({ blocks: blocks.map(({ kind, content }) => ({ [kind]: content })) });
  if (protocol === 'cfg') return blocks.map(({ kind, content }) => `@@${kind}\n${content}\n@@end\n`).join('');
  return blocks.map(({ kind, content }) => kind === 'js' ? `\`\`\`js live\n${content}\n\`\`\`` : content).join('\n');
}

function isolate(text: string, protocol: ModelProtocol) {
  const items = protocol === 'legacy' ? parseSource(text, true, true) : new BlockSourceParser(protocol, true).read(text, true);
  return isolateDependencies(items, text, protocol);
}

describe.each(modelProtocols)('%s 脚本依赖隔离', protocol => {
  it('把受阻视图归到原声明，只为独立的无授权引用记录跳过原因', () => {
    const raw = source(protocol,
      { kind: 'js', content: 'const [memory, setMemory]=useState(true); const data=JSON.stringify({记忆,memory}); const nested=data;' },
      { kind: 'jsx', content: '<CopyButton label="配置" text={data} />' },
      { kind: 'jsx', content: '<Text content={nested} />' },
      { kind: 'jsx', content: '<Text content={unrelated} />' },
      { kind: 'jsx', content: '<Text content="独立内容" />' },
    );
    const compiler = new SourceCompiler('blocked-view', { protocol, recover: true });
    const result = compiler.replace(raw, true);
    expect(inspectPlan(result.snapshot!).root.children).toHaveLength(1);
    expect(compiler.issues.map(issue => issue.kind)).toEqual(['missing', 'blocked']);
    const plan = compiler.repairPlan(true);
    expect(plan.targets.map(target => target.kind)).toEqual(['properties']);
    const unrelated = raw.indexOf('<Text content={unrelated}');
    expect(plan.skipped).toEqual([{ start: unrelated, end: unrelated + 1, reason: 'no-safe-edit', blocker: 'boundary' }]);
  });

  it('跟踪顶层状态、同一 const 中的独立声明以及跨块自由引用', async () => {
    const declaration = 'const cost = jobs * 单价, duration = jobs * 3;';
    const blocks: Block[] = [
      { kind: 'js', content: ['const [jobs, setJobs] = useState(2);', declaration].join('\n') },
      { kind: 'js', content: [
        'function bill(fee) { return cost + fee; }',
        'const balance = 100 - bill(1);',
        'function calculate({ 单价 }) { const cost = 1; return duration + 单价 + cost; }',
        'const valid = calculate({ 单价: 1 });',
      ].join('\n') },
      { kind: 'jsx', content: [
        '<Box>',
        '<Slider label="任务数" value={jobs} onChange={setJobs} />',
        '<Value value={cost} />',
        '<Value value={balance} />',
        '<Value value={valid} />',
        '</Box>',
      ].join('\n') },
    ];
    const text = source(protocol, ...blocks);
    const processed = isolate(text, protocol);
    expect(processed.discardedChecks).toBeGreaterThan(0);
    expect(processed.issues).toMatchObject([
      { kind: 'missing', source: declaration, provides: ['cost'], reads: ['jobs', '单价'], missing: ['单价'] },
      { kind: 'blocked', source: 'function bill(fee) { return cost + fee; }', provides: ['bill'], reads: ['cost'], missing: ['cost'] },
      { kind: 'blocked', source: 'const balance = 100 - bill(1);', provides: ['balance'], reads: ['bill'], missing: ['bill'] },
    ]);
    const missing = processed.issues[0];
    expect(text.slice(missing.start, missing.end)).toBe(declaration);
    const missingIndex = text.indexOf('单价');
    expect(missing.line).toBe(text.slice(0, missingIndex).split('\n').length);
    expect(missing.column).toBe(missingIndex - text.lastIndexOf('\n', missingIndex));
    expect(() => compileSource(text, 'charges', protocol)).toThrow(/已声明/);

    const compiler = new SourceCompiler('charges', { protocol, recover: true });
    const partial = compiler.replace(source(protocol, blocks[0], { kind: 'jsx',
      content: '<Box><Slider label="任务数" value={jobs} onChange={setJobs} /><Value value={duration} /></Box>',
    }), true).snapshot!;
    expect(compiler.replace(text, true)).toMatchObject({ suspended: true });
    const controller = new RuntimeController('charges', await createQuickJSEngine());
    try {
      await expect(controller.apply(partial)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().tree?.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Value']);
      const { nodeId, eventId } = partial.bindings[0];
      await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 5 }, partial.version))
        .resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().outputs).toEqual({ duration: 15 });

      const fixed = source(protocol, ...blocks.map((block, index) => index === 0
        ? { ...block, content: `const 单价 = 4;\n${block.content}` }
        : block));
      const restored = compiler.replace(fixed, true).snapshot!;
      expect(compiler.issues).toEqual([]);
      expect(restored.bindings[0]).toEqual(partial.bindings[0]);
      await expect(controller.apply(restored)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot()).toMatchObject({
        state: { jobs: 5 }, outputs: { cost: 20, balance: 79, valid: 17 },
      });
    } finally {
      controller.dispose();
    }
  });

  it('解析局部解构、循环和函数提升，隔离跨块故障与循环依赖', async () => {
    const text = source(protocol,
      { kind: 'js', content: [
        'const [jobs, setJobs] = useState(2);',
        'const rows = [{ quantity: jobs }];',
        'const names = new Set(["甲", "甲", "乙"]);',
        'for (var index = 0; index < 1; index++) { }',
      ].join('\n') },
      { kind: 'js', content: [
        'function charge(n) { return indirect(n); }',
        'function indirect(n) { const [first] = [n]; return first ? charge(first - 1) : missingPrice; }',
        'const invalid = charge(jobs);',
        'const calculate = () => sum(rows) * multiplier;',
        'const multiplier = 2;',
        'const visible = calculate();',
        'function sum(list) {',
        '  let result = 0;',
        '  for (const { quantity } of list) {',
        '    const { price: missingPrice } = { price: 1 };',
        '    result += quantity * missingPrice;',
        '  }',
        '  return result;',
        '}',
      ].join('\n') },
      { kind: 'js', content: 'const adjusted = visible + names.size + index;' },
      { kind: 'jsx', content: '<Box><Slider label="任务数" value={jobs} onChange={setJobs} /><Value value={invalid} /><Value value={adjusted} /></Box>' },
    );
    expect(() => compileSource(text, 'native-data', protocol)).toThrow(/已声明/);
    const processed = isolate(text, protocol);
    expect(processed.discardedChecks).toBeGreaterThan(0);
    expect(processed.issues).toMatchObject([
      { kind: 'blocked', provides: ['charge'], reads: ['indirect'], missing: ['indirect'] },
      { kind: 'missing', provides: ['indirect'], reads: ['charge', 'missingPrice'], missing: ['charge', 'missingPrice'] },
      { kind: 'blocked', provides: ['invalid'], reads: ['charge', 'jobs'], missing: ['charge'] },
    ]);
    const issue = processed.issues[1];
    const start = text.indexOf('missingPrice');
    expect(issue.line).toBe(text.slice(0, start).split('\n').length);
    expect(issue.column).toBe(start - text.lastIndexOf('\n', start));

    const compiler = new SourceCompiler('native-data', { protocol, recover: true });
    expect(compiler.replace(text, true)).toMatchObject({ suspended: true });
    const result = compiler.replace(text.replace(': missingPrice;', ': 11;'), true);
    expect(result.diagnostic).toBeUndefined();
    const snapshot = result.snapshot!;
    const controller = new RuntimeController('native-data', await createQuickJSEngine());
    try {
      await expect(controller.apply(snapshot)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().tree?.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Value', 'Value']);
      const { nodeId, eventId } = snapshot.bindings[0];
      await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 5 }, snapshot.version))
        .resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().outputs).toEqual({ invalid: 11, adjusted: 13 });
    } finally {
      controller.dispose();
    }
  });

  it('缺名实参使调用尚未发生，补全仍保留跨块调用的边界', () => {
    const text = source(protocol,
      { kind: 'js', content: [
        'const [memory, setMemory] = useState(true);',
        'const existing = { step: 1 };',
        'function update(record) { const alias = existing; alias.step = record.value ? 10 : 20; return alias.step; }',
      ].join('\n') },
      { kind: 'js', content: 'const calculate = record => update(record);' },
      { kind: 'jsx', content: '<Value value={existing.step} />' },
      { kind: 'js', content: 'const restored = calculate({value: missing});' },
      { kind: 'jsx', content: '<Value value={restored} />' },
    );
    const compiler = new SourceCompiler('effect-fact', { protocol, recover: true });
    expect(inspectPlan(compiler.replace(text, true).snapshot!).root.children).toHaveLength(1);
    expect(compiler.issues).toMatchObject([{ kind: 'missing', provides: ['restored'], reads: ['calculate', 'missing'] }]);
    expect(compiler.dependencyUnits.find(unit => unit.start === text.indexOf('restored ='))).toMatchObject({
      blocked: true, reads: [{ start: text.indexOf('calculate ='), data: false }],
    });

    const [target] = compiler.repairTargets(true);
    const edit = makeModelRecord(target, 'memory', protocol);
    expect(edit).toBeDefined();
    const repaired = applyRepairRecords(text, [edit!]);
    expect(inspectPlan(compileSource(repaired, 'effect-fact', protocol)).root.children).toHaveLength(2);
  });
});

it('将整条语句的 JSON 原文范围正确解码，保留字符串及换行转义', () => {
  const broken = 'const label = "费用" +\n  unavailable;';
  const text = source('json', { kind: 'js', content: broken + '\nconst status = "可用";' });
  const [issue] = isolate(text, 'json').issues;
  expect(issue).toMatchObject({ source: broken, line: 1, column: text.indexOf('unavailable') + 1 });
  expect(text.slice(issue.start, issue.end)).toBe(JSON.stringify(broken).slice(1, -1));
});

it('将同块词法初始化顺序交给原生执行，并保留跨块按序接入', () => {
  const text = source('cfg', { kind: 'js', content: 'const early = late, late = 4; const valid = late * 2;' },
    { kind: 'jsx', content: '<Value value={valid} />' });
  expect(isolate(text, 'cfg').issues).toEqual([]);
  expect(new SourceCompiler('order', { protocol: 'cfg', recover: true }).replace(text, true).snapshot?.outputs).toEqual(['valid']);
  const split = source('cfg', { kind: 'js', content: 'const early = late;' }, { kind: 'js', content: 'const late = 4;' });
  expect(isolate(split, 'cfg').issues).toMatchObject([{ kind: 'missing', provides: ['early'], missing: ['late'] }]);
});

it.each([
  ['missing + fetch("example.invalid")', '已声明的值'],
  ['missing + window.document.cookie', '已声明的值'],
  ['missing + ({ x: 1 }).constructor', '禁止读取'],
  ['missing + (count = 1)', '不能改写'],
  ['missing + (count.x = 1)', '不能改写'],
  ['missing + notDeclared()', '已声明的值'],
  ['missing + other.value()', '已声明的值'],
  ['missing + eval("2")', '已声明的值'],
])('即使同一声明中存在缺名，也全局拒绝 %s', (expression, message) => {
  const text = source('cfg', { kind: 'js', content: `const failed = ${expression}; const valid = 3;` },
    { kind: 'jsx', content: '<Value value={valid} />' });
  const result = new SourceCompiler('permission', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain(message);
});

it.each([
  ['const bad = missing, unused = [globalThis];', '已声明的值'],
  ['const bad = missing; const unused = fetch("example.invalid");', '已声明的值'],
  ['const bad = missing; function unused() { return window.x; }', '已声明的值'],
  ['const bad = missing; const [n, setN] = useState(2); const unused = (n = 3);', '不能改写'],
  ['const bad = missing; const unused = notDeclared();', '已声明的值'],
])('缺名隔离不能隐藏同一或独立声明中的权限错误', (content, message) => {
  const text = source('cfg', { kind: 'js', content: `${content}\nconst valid = 3;` },
    { kind: 'jsx', content: '<Value value={valid} />' });
  const result = new SourceCompiler('permission', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostics).toBeUndefined();
  expect(result.diagnostic?.message).toContain(message);
});

it.each([
  'let count = 0; count += missing; const valid = count;',
  'const items = []; const bad = items.push(1) + missing; const valid = items.length;',
  'let count = 0; function init() { count++; return missing; } const bad = init(); const valid = count;',
  'let count = 0; const counter = {valueOf() { count++; return count; }}; const bad = counter + 1 + missing; const valid = count;',
])('无法证明独立时不发布遗漏了副作用的结果', content => {
  const text = source('cfg', { kind: 'js', content }, { kind: 'jsx', content: '<Value value={valid} />' });
  const result = new SourceCompiler('effect', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain('可能改写其他计算');
});

it('无绑定的直接实参阻止调用执行，因此可隔离该缺名计算', () => {
  const text = source('cfg', { kind: 'js', content: 'const value = Math.max(0, missing); const valid = 2;' },
    { kind: 'jsx', content: '<Value value={valid} />' });
  expect(isolate(text, 'cfg').issues).toMatchObject([{ kind: 'missing', provides: ['value'], missing: ['missing'] }]);
  expect(new SourceCompiler('missing-arg', { protocol: 'cfg', recover: true }).replace(text, true).snapshot?.outputs)
    .toEqual(['valid']);
});

it.each(['{missing}', '[{nested: {missing}}]'])('允许独立控件在必读缺名实参 %s 所在前缀先出现', arg => {
  const raw = source('cfg', { kind: 'js', content: 'const [memory, setMemory] = useState(true);' },
    { kind: 'jsx', content: '<Checkbox checked={memory} onChange={setMemory} label="记忆"/>' },
    { kind: 'js', content: `const value = JSON.stringify(${arg});` });
  const compiler = new SourceCompiler('first', { protocol: 'cfg', recover: true });
  expect(inspectPlan(compiler.append(raw).snapshot!).root.children?.[0].type).toBe('Checkbox');
  expect(compiler.repairTargets(false)).toHaveLength(1);
});

it.each(['{maybe: flag && missing}', '[flag ? missing : 0]', '[() => missing]', '[items.push(1), missing]'])(
  '不以可跳过的读取或含副作用的实参 %s 解除发布暂停', arg => {
    const raw = source('cfg', { kind: 'js', content: `const items = [], flag = false; const x = JSON.stringify(${arg});` },
      { kind: 'jsx', content: '<Value value={items.length} />' });
    expect(new SourceCompiler('hold', { protocol: 'cfg', recover: true }).append(raw).suspended).toBe(true);
  },
);

it('不根据原生方法名推断静态依赖故障', () => {
  const text = source('cfg', { kind: 'js', content: 'const value = [1].unavailable(1);' },
    { kind: 'jsx', content: '<Value value={value} />' });
  expect(isolate(text, 'cfg').issues).toEqual([]);
  expect(compileSource(text, 'native-data', 'cfg').outputs).toEqual(['value']);
});

it('保持受阻的外部调用与独立根因的区间', () => {
  const text = source('cfg', { kind: 'js', content: [
    'let total = 1;',
    'const data = {value: missing};',
    'function increment(record) { if (record.value) total++; return total; }',
    'const restored = increment(data);',
    'const independent = JSON.stringify({value: unrelated});',
  ].join('\n') });
  const { issues: [root, restored, independent], conflict } = isolate(text, 'cfg');
  expect(conflict).toBeDefined();
  expect(root).toMatchObject({ kind: 'missing', provides: ['data'] });
  expect(restored).toMatchObject({ kind: 'blocked', provides: ['restored'], reads: ['increment', 'data'] });
  expect(independent).toMatchObject({ kind: 'missing', provides: ['independent'], missing: ['unrelated'] });
});

it('同一语句的部分声明恢复后，保留仍不能隔离的声明区间', () => {
  const content = [
    'let total = 1;',
    'const first = {value: missing}; const second = {value: another};',
    'function increment(record) { if (record.value) total++; return total; }',
    'const one = increment(first), two = increment(second);',
  ].join('\n');
  const before = isolate(source('cfg', { kind: 'js', content }), 'cfg');
  const after = isolate(source('cfg', { kind: 'js', content: content.replace('missing', 'true') }), 'cfg');
  expect(before.issues.at(-1)).toMatchObject({ kind: 'blocked', provides: ['one', 'two'] });
  expect(after.issues.at(-1)).toMatchObject({ kind: 'blocked', provides: ['two'] });
  expect(before.conflict).toBeDefined();
  expect(after.conflict).toBeDefined();
});

it('不裁决局部对象及原生调用的函数体为何写入，保留两处精确根因', () => {
  const text = source('cfg', { kind: 'js', content: [
    'const existing = { step: 1 };',
    'function build(record) {',
    '  const existing = {}; let steps = 1;',
    '  const assign = () => { const alias = existing; alias.step = steps++; };',
    '  assign(); return JSON.stringify({ ...existing, flag: record.value });',
    '}',
    'const output = build({value: missing});',
    'const other = new Map([["flag", {value: another}]]).get("flag");',
  ].join('\n') });
  const issues = isolate(text, 'cfg').issues;
  expect(issues).toMatchObject([
    { kind: 'missing', provides: ['output'], sites: [{ name: 'missing', role: 'field' }] },
    { kind: 'missing', provides: ['other'], sites: [{ name: 'another', role: 'field' }] },
  ]);
});

it('从 JSX 编译预算扣除被剔除声明已经使用的检查数', () => {
  const content = `const bad = [missing,${'0,'.repeat(8180)}0];`;
  const chart = '<Value value={(1 + 2) * (3 + 4) + (5 + 6) * (7 + 8)} />';
  const text = source('cfg', { kind: 'js', content }, { kind: 'jsx', content: chart });
  const result = new SourceCompiler('cost', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain('8192');
});

it('传递依赖被隔离后仍发布独立读数，未证明的对象转换继续挂起', () => {
  const input = (extra: string) => ['@@js','const broken = ;','@@end','@@js','const derived = broken + 1;','@@end',
    '@@js', extra, '@@end','@@jsx','<Value value={42}/>','@@end',''].join('\n');
  const check = (script: string) => new SourceCompiler('edges',{protocol:'cfg',recover:true}).replace(input(script),true);
  expect(check('const transitive = derived + 1;').snapshot).toBeDefined();
  expect(check('const data = {valueOf(){return 1}}; const x = data + derived;').suspended).toBe(true);
});
