import { SourceCompiler } from '@iui/compiler';
import { applyRepairRecords, type RepairRecord } from '@iui/protocol';
import { expect, it } from 'vitest';
import { preservesIsolation } from './review';

const left = '<Text wrong content="首项"/>';
const right = '<Text typo content="后项"/>';
const source = ['@@jsx', '<Box>', left, right, '<Text content="独立项"/>', '</Box>', '@@end', ''].join('\n');

function edit(fragment: string, replacement: string): RepairRecord {
  const start = source.indexOf(fragment);
  return { method: 'model', code: 'model.jsx', start, end: start + fragment.length,
    line: source.slice(0, start).split('\n').length, column: 1, replacement };
}

function inspect(edits: RepairRecord[]) {
  const compiler = new SourceCompiler('source-sites', { protocol: 'cfg', recover: true });
  const result = compiler.replace(applyRepairRecords(source, edits), true);
  expect(result.diagnostic).toBeUndefined();
  return compiler;
}

it('原文偏移平移不改变故障身份，单纯重编没有进展', () => {
  const before = inspect([]);
  const first = edit(left, '<Text content="首项"/>');
  expect(preservesIsolation(before, inspect([first]), source, [], [first])).toBe(true);
  expect(preservesIsolation(before, inspect([]), source, [], [])).toBe(false);
});

it('故障总数变少也不能引入新的故障位置', () => {
  const before = inspect([]);
  const edits = [edit(left, '<Text content="首项"/>'), edit(right, '<Box><Text added content="后项"/></Box>')];
  const after = inspect(edits);
  expect(after.unresolvedCount).toBeLessThan(before.unresolvedCount);
  expect(preservesIsolation(before, after, source, [], edits)).toBe(false);
});
