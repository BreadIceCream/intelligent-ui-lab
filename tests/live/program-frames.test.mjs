import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProgramApplier, ProgramFrameError, withAnswerId } from './program-frames.mjs';

const envelope = { schemaVersion: 1, answerId: 'capture' };
const snapshot = (version, type = 'program.snapshot') => ({ ...envelope, type, program: { ...envelope, version } });
const records = (version, modelCount) => ({ ...envelope, type: 'repair.records', version,
  repairs: Array.from({ length: modelCount }, () => ({ method: 'model' })) });
const terminal = { ...envelope, type: 'answer.complete' };
const localRepair = { method: 'local', code: 'jsx.enum', start: 1, end: 3, line: 1, column: 2, replacement: 'md' };

function runtime(rejected = []) {
  const calls = [];
  return { calls, controller: { async apply(program, _signal, options) {
    calls.push([program.version, options?.preserveVisible ?? false]);
    return { status: rejected.includes(program.version) ? 'rejected' : 'committed' };
  } } };
}

test('首个候选、累计重试和原文备用各自以保护方式试算', async () => {
  const { calls, controller } = runtime([2, 3]);
  const applier = createProgramApplier(controller);
  await applier.apply(snapshot(1));
  await applier.apply(records(2, 1));
  await applier.apply(snapshot(2));
  await applier.apply(records(3, 1));
  await applier.apply(snapshot(3));
  const baseline = { ...snapshot(4, 'repair.baseline'), repairs: [localRepair] };
  assert.equal(await applier.apply(baseline), undefined);
  assert.deepEqual(calls, [[1, false], [2, true], [3, true]]);
  const outcome = await applier.apply(terminal);
  assert.deepEqual(calls, [[1, false], [2, true], [3, true], [4, true]]);
  assert.equal(outcome.frame, baseline);
  assert.deepEqual(outcome.repairs, [localRepair]);
  assert.equal(outcome.result.status, 'committed');
  assert.equal(applier.unresolvedRepair, true);
});

test('旧修复生效后沿用普通后续快照，更新遭拒时保留旧修复并跳过备用', async () => {
  const { calls, controller } = runtime([4]);
  const applier = createProgramApplier(controller);
  await applier.apply(snapshot(1));
  for (const [version, count] of [[2, 1], [3, 1], [4, 2]]) {
    await applier.apply(records(version, count));
    await applier.apply(snapshot(version));
  }
  await applier.apply({ ...snapshot(5, 'repair.baseline'), repairs: [localRepair] });
  const outcome = await applier.apply(terminal);
  assert.equal(outcome.attempted, false);
  assert.equal(outcome.reason, 'model-applied');
  assert.deepEqual(outcome.repairs, []);
  assert.equal(applier.unresolvedRepair, true);
  assert.deepEqual(calls, [[1, false], [2, true], [3, false], [4, true]]);
});

test('曾遭拒的模型记录在同一累计候选提交后转为生效', async () => {
  const { calls, controller } = runtime([2]);
  const applier = createProgramApplier(controller);
  await applier.apply(snapshot(1));
  await applier.apply(records(2, 1));
  await applier.apply(snapshot(2));
  assert.equal(applier.unresolvedRepair, true);
  await applier.apply(records(3, 1));
  await applier.apply(snapshot(3));
  assert.equal(applier.unresolvedRepair, false);
  assert.deepEqual(calls, [[1, false], [2, true], [3, true]]);
});

test('备用程序保持终态顺序和回答归属', async () => {
  const { calls, controller } = runtime([2]);
  const applier = createProgramApplier(controller);
  await applier.apply(snapshot(1));
  await applier.apply(records(2, 1));
  await applier.apply(snapshot(2));
  await assert.rejects(applier.apply(snapshot(4, 'repair.baseline')), ProgramFrameError);
  const baseline = snapshot(3, 'repair.baseline');
  assert.deepEqual(withAnswerId(baseline, 'replay'), { ...baseline, answerId: 'replay', program: { ...baseline.program, answerId: 'replay' } });
  assert.equal(baseline.program.answerId, 'capture');
  await applier.apply(baseline);
  await assert.rejects(applier.apply(snapshot(4)), ProgramFrameError);
  assert.deepEqual(calls, [[1, false], [2, true]]);
});
