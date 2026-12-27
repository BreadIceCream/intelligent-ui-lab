import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const document = readFileSync(new URL('../../../docs/model-evaluation.md', import.meta.url), 'utf8');
const rows = [...document.matchAll(/^\| (\d\d) \| ([^|\r\n]+) \| ([^|\r\n]+) \|\s*$/gmu)];
assert.equal(rows.length, 30, '泛化题库必须包含已登记的 30 题');
const questions = rows.map(([, code, text, target], i) => {
  assert.equal(Number(code), i + 1, '题库应按登记编号排列');
  const question = text.trim();
  const expected = target.trim();
  assert(question.length > 0 && question.length <= 500 && expected.length > 0, '问题和验收目标不完整');
  return { code, index: i + 1, question, expected, interactive: i < 24, holdout: i >= 20 && i < 24 };
});
assert.equal(new Set(questions.map(row => row.question)).size, questions.length, '题干重复');

// 同题的轮次分散到三轮，采集器只把 question 作为用户输入。
export const generalizationCases = Object.freeze([1, 2, 3].flatMap(round =>
  questions.map(({ code, ...rest }) => Object.freeze({ id: `G${code}R${round}`, ...rest, round }))));
