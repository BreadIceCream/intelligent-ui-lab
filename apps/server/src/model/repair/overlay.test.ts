import { inspectPlan, SourceCompiler, type CompileDiagnostic } from '@iui/compiler';
import { applyRepairRecords, type RepairRecord } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { mergeRecords, originalDiagnostic, preservesPlan } from './overlay';

function recordAt(source: string, start: number, end: number, replacement: string, method: RepairRecord['method']): RepairRecord {
  const lines = source.slice(0, start).split(/\r\n|[\r\n\u2028\u2029]/u);
  return { method, code: 'test', start, end, replacement, line: lines.length, column: lines.at(-1)!.length + 1 };
}

function record(source: string, text: string, replacement: string, method: RepairRecord['method']): RepairRecord {
  const start = source.indexOf(text);
  return recordAt(source, start, start + text.length, replacement, method);
}

describe('合并模型和本地修复记录', () => {
  it('精确映回扩长、删除及多种换行前后的 UTF-16 区间', () => {
    const raw = '🧪 before\r\nDAMAGED\u2028🧪 after LEFTDELETERIGHT';
    const model = [record(raw, 'DAMAGED', 'new\r\ntext', 'model'), record(raw, 'DELETE', '', 'model')];
    const candidate = applyRepairRecords(raw, model);
    const local = [
      record(candidate, 'before', '先', 'local'), record(candidate, 'after', '后', 'local'),
      record(candidate, 'LEFT', '左', 'local'), record(candidate, 'RIGHT', '右', 'local'),
    ];
    const merged = mergeRecords(raw, model, local);
    expect(merged).toEqual([
      record(raw, 'before', '先', 'local'), model[0], record(raw, 'after', '后', 'local'),
      record(raw, 'LEFT', '左', 'local'), model[1], record(raw, 'RIGHT', '右', 'local'),
    ]);
    expect(applyRepairRecords(raw, merged)).toBe('🧪 先\r\nnew\r\ntext\u2028🧪 后 左右');
  });

  it('拒绝覆盖模型新增内容或跨过模型删除的原文', () => {
    const raw = 'firstDAMAGEsecond';
    const replace = record(raw, 'DAMAGE', 'REPAIRED', 'model');
    const candidate = applyRepairRecords(raw, [replace]);
    expect(() => mergeRecords(raw, [replace], [record(candidate, 'PAIRED', 'x', 'local')])).toThrow(/重叠/u);
    const remove = record(raw, 'DAMAGE', '', 'model');
    expect(() => mergeRecords(raw, [remove], [record('firstsecond', 'stse', 'x', 'local')])).toThrow(/重叠/u);
  });

  it('使用共享校验拒绝合并后超过 64 条的记录', () => {
    const raw = 'a'.repeat(65);
    const model = Array.from({ length: 33 }, (_, index) => recordAt(raw, index, index + 1, 'x', 'model'));
    const candidate = applyRepairRecords(raw, model);
    const local = Array.from({ length: 32 }, (_, index) => recordAt(candidate, index + 33, index + 34, 'y', 'local'));
    expect(() => mergeRecords(raw, model, local)).toThrow(/修复记录无效/u);
  });
});

it('将诊断定位到原始保留文字或模型替换的原始起点', () => {
  const raw = '🧪\r\nBAD\u2028<Footer />';
  const model = [record(raw, 'BAD', 'const x =\n  1;', 'model')];
  const diagnostic: CompileDiagnostic = { stage: 'compile', message: '错误', line: 3, column: 3 };
  const reason = { code: 'compile.unknown-component' } as const;
  Object.defineProperty(diagnostic, 'reason', { value: reason });
  const rebased = originalDiagnostic(raw, model, diagnostic);
  expect(rebased).toEqual({ ...diagnostic, line: 2, column: 1 });
  expect(rebased.reason).toBe(reason);
  expect(originalDiagnostic(raw, model, { ...diagnostic, line: 4 })).toEqual(diagnostic);
  const wholeLine: CompileDiagnostic = { stage: 'compile', message: '错误', line: 4 };
  expect(originalDiagnostic(raw, model, wholeLine)).toEqual({ ...wholeLine, line: 3 });
});

function compilePair() {
  const raw = [
    '@@js\nconst [value, setValue] = useState(20); const [other, setOther] = useState(20);\n@@end',
    '@@js\nconst converted = missing + value;\n@@end',
    '@@jsx\n<Box>',
    '  <Slider value={value} onChange={setValue} />',
    '  <Value value={converted} />',
    '  <Slider label="温度" value={value} onChange={v => setValue(v + 1)} />',
    '  <CopyButton text="复制此内容" />',
    '  <Value value={value * 2} />',
    '</Box>\n@@end\n',
  ].join('\n');
  const repaired = raw.replace('missing + value', 'value * 1.8 + 32').replace('<Slider value=', '<Slider label="已补回" value=');
  const compile = (source: string) => inspectPlan(
    new SourceCompiler('repair-check', { protocol: 'cfg', recover: true }).replace(source, true).snapshot!,
  );
  return { before: compile(raw), after: compile(repaired) };
}

describe('核对候选编译计划', () => {
  it('允许恢复原有缺失控件和计算，保留旧绑定并接受临时输出重编号', () => {
    const { before, after } = compilePair();
    expect(before.outputs).toEqual(['$out0']);
    expect(after.outputs).toEqual(['converted', '$out1']);
    expect(before.bindings).toHaveLength(1);
    expect(after.bindings).toHaveLength(2);
    expect(after.bindings[1].action?.source).not.toBe(before.bindings[0].action?.source);
    expect(preservesPlan(before, after)).toBe(true);
  });

  it('拒绝覆盖原有内容、节点顺序、状态、写权限和目标', () => {
    const { before, after } = compilePair();
    let changed = structuredClone(after);
    Object.assign(changed.root.children![0].children![3].props, { text: '换一个复制目标' });
    expect(preservesPlan(before, changed)).toBe(false);
    changed = structuredClone(after);
    changed.root.children![0].children!.reverse();
    expect(preservesPlan(before, changed)).toBe(false);
    changed = structuredClone(after);
    changed.states.value = 30;
    expect(preservesPlan(before, changed)).toBe(false);
    changed = structuredClone(after);
    changed.bindings[1].action!.writes.push('other');
    expect(preservesPlan(before, changed)).toBe(false);
    changed = structuredClone(after);
    changed.bindings[1].state = 'other';
    changed.bindings[1].action!.writes = ['other'];
    changed.targets.find(target => target.nodeId === changed.bindings[1].nodeId)!.state = 'other';
    expect(preservesPlan(before, changed)).toBe(false);
    changed = structuredClone(after);
    changed.targets.at(-1)!.output = 'missing';
    expect(preservesPlan(before, changed)).toBe(false);
    expect(preservesPlan(undefined, changed)).toBe(false);
  });
});
