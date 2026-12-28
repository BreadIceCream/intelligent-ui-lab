import test from 'node:test';
import assert from 'node:assert/strict';
import { assessLab, meetsLabTarget, readLabMetrics } from './lab-evidence.mjs';

const text = '预计总费用\n\n$18.48\n预算 $30.00\n并发折算耗时\n82.5 分钟';
const sample = {
  tasks: { initial: 100, actual: 110 }, text,
  checklist: { before: 0, after: 1, progress: 25, count: 1 },
  copied: '任务数：110；并发数：4\n总费用：$18.48；剩余预算：$11.52',
};

test('只核对有明确标签的概览读数，基线列、任务提示或日期不能代替它', () => {
  assert.deepEqual(readLabMetrics(text), { cost: 18.48, minutes: 82.5 });
  assert.equal(meetsLabTarget(readLabMetrics('预计总费用\n$16.80\n预计耗时\n75 分钟\n示例 18.48 82.5')), false);
  assert.equal(meetsLabTarget(readLabMetrics('总费用\t$18.48\t$22\n耗时\t82.5 分钟\t90 分钟')), null);
  assert.equal(meetsLabTarget(readLabMetrics(text + '\n总费用\n$20.00')), null);
  assert.equal(meetsLabTarget(readLabMetrics('预计费用：$18.4801\n预计总耗时：82.5 分钟')), false);
  assert.equal(meetsLabTarget(readLabMetrics('预计费用：$11.00')), false);
});

test('有操作、正确读数和最新复制三项证据才判定对应目标通过', () => {
  const { checks } = assessLab(sample);
  assert.equal(checks.labTargetReached, true);
  assert.equal(checks.labCostAndDuration, true);
  assert.equal(checks.labChecklistCountUpdated, true);
  assert.equal(checks.labChecklistProgress, true);
  assert.equal(checks.labCopyIncludesCurrentTaskAndCost, true);
  assert.equal(checks.labCopiedNumbersMatch, true);
});

test('前置操作缺失与有可验证的错误结果分开记录', () => {
  const unresolved = assessLab({ text, copied: sample.copied }).checks;
  for (const key of ['labTargetReached', 'labCostAndDuration', 'labChecklistCountUpdated', 'labChecklistProgress',
    'labCopiedNumbersMatch', 'labCopyIncludesCurrentTaskAndCost']) assert.equal(unresolved[key], null);
  const stale = assessLab({ ...sample, tasks: { initial: 100, actual: 100 } }).checks;
  assert.equal(stale.labTargetReached, false);
  assert.equal(stale.labCostAndDuration, null);
  assert.equal(stale.labCopiedNumbersMatch, null);
  const wrong = assessLab({ ...sample, text: text.replace('82.5', '80.5'),
    checklist: { before: 0, after: 1, progress: 50, count: 0 } }).checks;
  assert.equal(wrong.labCostAndDuration, false);
  assert.equal(wrong.labChecklistProgress, false);
  assert.equal(wrong.labChecklistCountUpdated, false);
  assert.equal(assessLab({ ...sample, copied: null }).checks.labClipboardWritten, false);
});

test('复制数值和原始格式单列，只接受浮点表示误差', () => {
  const json = totalCost => JSON.stringify({ tasks: 110, result: { totalCost }, notes: '110 与 18.48' });
  const raw = assessLab({ ...sample, copied: json(110 * (0.12 + 0.03 + 0.018)) });
  assert.equal(raw.checks.labCopiedNumbersMatch, true);
  assert.equal(raw.checks.labCopyIncludesCurrentTaskAndCost, false);
  assert.equal(raw.copy.cost, 18.479999999999997);
  for (const cost of [18.47, 18.49, 18.48001, 118.48]) {
    const { checks } = assessLab({ ...sample, copied: json(cost) });
    assert.equal(checks.labCopiedNumbersMatch, false);
    assert.equal(checks.labCopyIncludesCurrentTaskAndCost, false);
  }
  assert.equal(assessLab({ ...sample, copied: '任务数：1100\n预计费用：$18.48' }).checks.labCopiedNumbersMatch, false);
  assert.equal(assessLab({ ...sample, copied: '备注：110 项\n预算：$18.48' }).checks.labCopiedNumbersMatch, null);
  assert.equal(assessLab({ ...sample, copied: '{"tasks":110,"cost":18.48,"result":{"totalCost":19}}' }).checks.labCopiedNumbersMatch, null);
});

test('原本已是目标值不能代替实际输入，一次勾选改变多项会留下失败', () => {
  const same = assessLab({ ...sample, tasks: { initial: 110, actual: 110 } }).checks;
  assert.equal(same.labDefaultTasks, false);
  assert.equal(same.labCostAndDuration, null);
  assert.equal(same.labCopiedNumbersMatch, null);
  const extra = assessLab({ ...sample, checklist: { before: 0, after: 2, count: 1, progress: 25 } }).checks;
  assert.equal(extra.labChecklistToggled, false);
  assert.equal(extra.labChecklistCountUpdated, false);
  assert.equal(extra.labChecklistProgress, false);
});
