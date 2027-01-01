import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, makeModelRecord, SourceCompiler, type DependencyIssue, inspectPlan } from './index';
import { findRepairTargets } from './repair-targets';

type Block = { js: string } | { jsx: string };

function encode(protocol: ModelProtocol, blocks: Block[], final = true): string {
  if (protocol === 'json') return `{"blocks":[${blocks.map(block => JSON.stringify(block)).join(',')}${final ? ']}' : ''}`;
  if (protocol === 'cfg') return blocks.map(block => 'js' in block
    ? `@@js\n${block.js}\n@@end\n` : `@@jsx\n${block.jsx}\n@@end\n`).join('');
  return blocks.map(block => 'js' in block ? `\`\`\`js live\r\n${block.js}\r\n\`\`\`\r\n` : `${block.jsx}\r\n`).join('');
}

const setup = { js: 'const [notes, setNotes] = useState("敏感初值😀"); const [标题, set标题] = useState("其他初值"); const internal = "不得发送";' };
const output = { jsx: '<Text content={snapshot.记录.备注} />' };

describe.each(modelProtocols)('%s 对象字段引用补全', protocol => {
  it.each(['shorthand', 'explicit'] as const)('闭合后可提取 %s 字段并保留键和精确区间', async (kind) => {
    const missing = kind === 'shorthand' ? '备注' : '缺失';
    const field = kind === 'shorthand' ? missing : `"备注": ${missing}`;
    const script = { js: `const snapshot = {标记: "😀", 记录: {${field}, 保留: "不公开"}};` };
    const blocks = [setup, script];
    const rawMissing = protocol === 'json' ? kind === 'shorthand' ? '\\u5907\\u6ce8' : '\\u7f3a\\u5931' : missing;
    const encodeMissing = (source: string) => source.replace(kind === 'shorthand' ? '{备注,' : ': 缺失,',
      kind === 'shorthand' ? `{${rawMissing},` : `: ${rawMissing},`);
    const prefix = encodeMissing(encode(protocol, blocks, false));
    const compiler = new SourceCompiler('reference', { protocol, recover: true });
    compiler.append(prefix.slice(0, prefix.indexOf(rawMissing) + rawMissing.length));
    expect(compiler.repairTargets(false)).toEqual([]);
    compiler.append(prefix.slice(prefix.indexOf(rawMissing) + rawMissing.length));

    const [target] = compiler.repairTargets(false);
    expect(target?.input).toMatchObject({ kind: 'reference', source: field, available: ['notes', '标题'], required: [] });
    expect(JSON.stringify(target.input)).not.toMatch(/敏感初值|其他初值|不得发送|不公开|snapshot|useState|setNotes|internal/);
    const record = makeModelRecord(target, 'notes', protocol)!;
    expect(record).toMatchObject({ method: 'model', code: 'model.reference', replacement: kind === 'shorthand' ? '备注: notes' : 'notes' });
    const start = prefix.indexOf(rawMissing);
    const lines = prefix.slice(0, start).split(/\r\n|\n/u);
    expect(record).toMatchObject({ start, end: start + rawMissing.length, line: lines.length, column: lines.at(-1)!.length + 1 });
    const complete = encodeMissing(encode(protocol, [...blocks, output]));
    const effective = applyRepairRecords(complete, [record]);
    expect(complete.slice(record.start, record.end)).toBe(rawMissing);
    expect(effective).toBe(complete.slice(0, start) + record.replacement + complete.slice(record.end));
    const program = compileSource(effective, 'reference', protocol);
    const engine = await createQuickJSEngine();
    try {
      const { $ui, ...values } = await engine.evaluate(
        program.source, { notes: '用户当前备注', 标题: '原值' }, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' },
      );
      expect(Object.values(values)).toEqual(['用户当前备注']);
      expect($ui).toMatchObject({ children: [{ type: 'Text', props: { content: '用户当前备注' } }] });
    } finally {
      engine.dispose();
    }
  });

  it('无法安全裁剪原生调用时仍可提取字段目标并复编', () => {
    const script = { js: 'const snapshot = {备注, 结果: {费用: Number((1.23).toFixed(2))}}; const serialized = JSON.stringify(snapshot, null, 2);' };
    const serialized = { jsx: '<Text content={serialized} />' };
    const compiler = new SourceCompiler('reference', { protocol, recover: true });
    const prefix = encode(protocol, [setup, script], false);
    const blocked = compiler.append(prefix);
    expect(blocked.suspended).toBe(true);
    expect(blocked.snapshot).toBeUndefined();
    expect(compiler.repairTargets(false).map(({ input }) => input)).toMatchObject([{ kind: 'reference', source: '备注' }]);

    const [target] = compiler.repairTargets(false);
    const full = encode(protocol, [setup, script, serialized]);
    const record = makeModelRecord(target, 'notes', protocol)!;
    expect(full.slice(record.start, record.end)).toBe('备注');
    const program = compileSource(applyRepairRecords(full, [record]), 'reference', protocol);
    expect(program.source).toContain('JSON.stringify');
    expect(inspectPlan(program).root.children).toHaveLength(1);
  });
});

it('参考目标只接受精确允许的状态名', () => {
  const compiler = new SourceCompiler('reference', { protocol: 'cfg', recover: true });
  compiler.append(encode('cfg', [setup, { js: 'const snapshot = {备注: missing};' }]));
  const [target] = compiler.repairTargets(false);
  expect(makeModelRecord(target, '标题', 'cfg')?.replacement).toBe('标题');
  for (const invalid of ['internal', 'setNotes', 'globalThis', 'notes()', ' notes ', 'notes;let x=0', 'notes /*注释*/',
    'notes = 标题', 'notes + 标题', '"notes"', 'notes.foo', '\\u006eotes', 'null', '', '备注: notes', 'notes\n']) {
    expect(makeModelRecord(target, invalid, 'cfg'), invalid).toBeUndefined();
  }
});

it.each(['missing', 'another'])('按原文位置成组修复相同或不同的缺名 %s', second => {
  const protocol = 'cfg';
  const raw = encode(protocol, [setup, { js: `const snapshot = {备注: missing, 别名: ${second}};` },
    { jsx: '<Text content={snapshot.备注}/>' }]);
  const compiler = new SourceCompiler('reference', { protocol, recover: true });
  compiler.replace(raw, true);
  const targets = compiler.repairTargets(true);
  expect(targets.map(target => target.input.source)).toEqual(['备注: missing', `别名: ${second}`]);
  expect(targets[0].group).toBeDefined();
  expect(targets[0].group).toBe(targets[1].group);
  const records = targets.map(target => makeModelRecord(target, 'notes', protocol)!);
  const result = applyRepairRecords(raw, records);
  expect(result).toContain('{备注: notes, 别名: notes}');
  expect(() => compileSource(result, 'reference', protocol)).not.toThrow();
});

it.each([
  'const snapshot = {备注: missing, 备注: notes};',
  'const snapshot = {记录: {备注: missing}, 记录: {备注: notes}};',
  'const snapshot = {["备注"]: missing};',
  'const snapshot = {...{}, 备注: missing};',
  'const snapshot = {__proto__: missing};',
  'const snapshot = {toJSON: missing};',
  'const snapshot = {备注: missing(notes)};',
  'const snapshot = {备注: (missing = notes)};',
  'const snapshot = {备注: (missing, notes)};',
  'const snapshot = () => { const notes = "遮蔽"; return {备注: missing}; };',
  'let snapshot = {备注: missing};',
])('拒绝没有唯一静态字段值的目标 %s', js => {
  const compiler = new SourceCompiler('reference', { protocol: 'cfg', recover: true });
  compiler.append(encode('cfg', [setup, { js }]));
  expect(compiler.repairTargets(false)).toEqual([]);
  expect(compiler.repairTargets(true)).toEqual([]);
});

it('只列出目标以前声明的至多 32 个状态名', () => {
  const script = { js: 'const snapshot = {备注: missing}; const [later, setLater] = useState("晚到");' };
  const compiler = new SourceCompiler('reference', { protocol: 'cfg', recover: true });
  compiler.append(encode('cfg', [{ js: 'const ordinary = "局部变量";' }, script]));
  expect(compiler.repairTargets(false)).toEqual([]);

  const states = Array.from({ length: 33 }, (_, index) => `const [value${index}, setValue${index}] = useState(${index});`);
  compiler.replace(encode('cfg', [{ js: states.join('\n') }, script]));
  const [target] = compiler.repairTargets(false);
  expect(target.input.available).toEqual(states.slice(0, 32).map((_, index) => `value${index}`));
  expect(makeModelRecord(target, 'later', 'cfg')).toBeUndefined();
  expect(makeModelRecord(target, 'value32', 'cfg')).toBeUndefined();
});

it('本地修复前的声明不能单独解析时跳过可选候选', () => {
  const original = 'const snapshot = {备注: missing, 说明: `错误引号"};';
  const issue: DependencyIssue = { key: 'script:0', kind: 'missing', line: 1, column: original.indexOf('missing') + 1,
    start: 0, end: original.length, source: original, missing: ['missing'], provides: ['snapshot'], reads: ['missing'] };
  for (const final of [false, true]) {
    expect(findRepairTargets([], [issue], [], original, 'cfg', final)).toEqual([]);
  }
});
