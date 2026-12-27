import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';

it('预登记问题与模型输入隔离，30 题每轮各一次', () => {
  const ids = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    import {generalizationCases} from './tests/live/generalization/cases.mjs';
    console.log(JSON.stringify(generalizationCases));
  `], { encoding: 'utf8' })) as Array<{ id: string; index: number; question: string; expected: string; interactive: boolean; holdout: boolean; round: number }>;
  expect(new Set(ids.map(row => row.id)).size).toBe(90);
  expect(ids.filter(row => row.interactive)).toHaveLength(72);
  expect(ids.filter(row => row.holdout)).toHaveLength(12);
  for (let i = 1; i <= 30; i++) {
    const group = ids.filter(row => row.index === i);
    expect(group.map(row => row.round)).toEqual([1, 2, 3]);
    expect(new Set(group.map(row => row.question)).size).toBe(1);
    for (const row of group) {
      expect(row.question).not.toContain(row.id);
      expect(row.question).not.toContain(row.expected);
      expect(row.id).toBe(`G${String(i).padStart(2, '0')}R${row.round}`);
    }
  }
});
