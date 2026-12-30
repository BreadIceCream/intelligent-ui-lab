import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCaptureArguments, publicCaptureConfig, resolveCaptureConfig, validateCaptureOverrides } from './capture-config.mjs';

const args = ['--live', 'synthetic', '--protocol', 'cfg'];
const requested = ['--model', 'gpt-6-luna', '--effort', 'max', '--repair-model', 'repair-b',
  '--repair-effort', 'medium', '--timeout-ms', '600000'];
const parse = rest => parseCaptureArguments([...args, ...rest], 8);

test('保留基线与修复专项的配置，子进程使用原始 CLI 值', () => {
  const plan = parse(['--natural', '--workers', '3', ...requested, 'LAB']);
  assert.equal(plan.bound, true);
  assert.equal(plan.workers, 3);
  assert.deepEqual(plan.overrideArgs, requested);
  assert.deepEqual(plan.overrides, { model: 'gpt-6-luna', effort: 'max', repairModel: 'repair-b',
    repairEffort: 'medium', timeoutMs: 600000 });
  const child = parse(['--natural', '--resume', '--assigned-slot', ...plan.overrideArgs, 'LAB']);
  assert.deepEqual(child.overrides, plan.overrides);
  assert.equal(child.workers, 1);
  assert.equal(parse(['--baseline', '--workers', '3', ...requested]).bound, true);
  assert.equal(parse(['--natural', 'LAB']).bound, false);
});

test('拒绝无效档位、重复参数、离线覆盖和未授权修复选项', () => {
  for (const switches of [['--repair-effort', 'low'], ['--timeout-ms', '0'], ['--timeout-ms', '2147483648'],
    ['--effort', 'high', '--effort', 'max'], ['--workers', '99'], ['--unknown']]) {
    assert.throws(() => parse([...switches, 'LAB']));
  }
  assert.throws(() => parseCaptureArguments(['--offline', 'synthetic', '--protocol', 'cfg', '--effort', 'max', 'LAB'], 8));
  assert.throws(() => validateCaptureOverrides(parse(['--effort', 'none', 'LAB']).overrides, () => true, value => value === 'max'));
  assert.throws(() => validateCaptureOverrides(parse(['--model', 'synthetic-invalid', 'LAB']).overrides, () => false, () => true));
});

test('仅使用已登记的模型，覆盖不修改配置并保留修复预算', async () => {
  const stored = Object.freeze({ enabled: true, model: 'default', apiKey: 'synthetic-canary-not-a-key', maxOutputTokens: 900,
    repair: Object.freeze({ model: 'repair-a', reasoningEffort: 'low', maxRequests: 4, maxTargets: 3 }) });
  const reads = [];
  const read = async model => {
    reads.push(model);
    return [undefined, 'gpt-6-luna', 'repair-b', 'repair-a'].includes(model)
      ? { ...stored, model: model ?? stored.model } : { enabled: false };
  };
  const { overrides } = parse(['--baseline', ...requested]);
  const selected = await resolveCaptureConfig(read, overrides, true, Boolean);
  const publicSettings = publicCaptureConfig(selected, overrides.effort);
  assert.deepEqual(reads, ['gpt-6-luna', 'repair-b']);
  assert.equal(publicSettings.model, 'gpt-6-luna');
  assert.equal(publicSettings.reasoningEffort, 'max');
  assert.equal(publicSettings.timeoutMs, 600000);
  assert.equal(publicSettings.repair.model, 'repair-b');
  assert.equal(publicSettings.repair.reasoningEffort, 'medium');
  assert.equal(publicSettings.repair.maxRequests, 4);
  assert.equal(stored.repair.model, 'repair-a');
  const noLimits = publicCaptureConfig(await resolveCaptureConfig(async model => ({
    ...stored, model: model ?? stored.model, maxOutputTokens: undefined,
    repair: { ...stored.repair, maxRequests: undefined },
  }), {}, true, Boolean));
  assert.equal(noLimits.timeoutMs, null);
  assert.equal(noLimits.maxOutputTokens, null);
  assert.equal(noLimits.repair.maxRequests, 1);
  assert.doesNotMatch(JSON.stringify(publicSettings), /synthetic-canary/);
  await assert.rejects(resolveCaptureConfig(read, { model: 'outside' }, true, Boolean), /已登记的主模型/);
  await assert.rejects(resolveCaptureConfig(read, { repairModel: 'outside' }, true, Boolean), /已登记的修复模型/);
  await assert.rejects(resolveCaptureConfig(read, {}, false, Boolean), /关闭模型修复/);
  await assert.rejects(resolveCaptureConfig(async () => ({ ...stored, repair: undefined }), {}, true, Boolean), /开启修复/);
});
