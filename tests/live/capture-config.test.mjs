import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEvaluationMaterialCheck, parseCaptureArguments, publicCaptureConfig, resolveCaptureConfig, validateCaptureOverrides } from './capture-config.mjs';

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

test('独立套件固定 C 和全量题目，子进程继承真实批次设置', () => {
  const defaults = parseCaptureArguments(['--live', 'synthetic', '--suite', 'test'], 8);
  assert.equal(defaults.suite, 'test');
  assert.equal(defaults.protocol, 'cfg');
  assert.equal(defaults.workers, 3);
  assert.equal(defaults.bound, true);
  assert.deepEqual(defaults.requestedIds, []);
  assert.deepEqual(defaults.overrides, { model: 'gpt-6-luna', effort: 'max', repairModel: 'gpt-6-luna', repairEffort: 'max' });
  const validation = ['--live', 'validation-run', '--suite', 'validation', '--from-test', 'test-run'];
  const plan = parseCaptureArguments([...validation, '--model', 'generation-b', '--repair-effort', 'low'], 8);
  const child = parseCaptureArguments([...validation, ...plan.overrideArgs, '--resume', '--assigned-slot', 'V01'], 8);
  assert.equal(child.fromTest, 'test-run');
  assert.equal(child.workers, 1);
  assert.deepEqual(child.requestedIds, ['V01']);
  assert.deepEqual(child.overrides, { model: 'generation-b', effort: 'max', repairModel: 'gpt-6-luna', repairEffort: 'low' });
  assert.deepEqual(child.overrides, plan.overrides);
  assert.deepEqual(parseCaptureArguments(['--offline', 'synthetic', '--suite', 'validation'], 8).overrides, {});
});

test('独立套件拒绝挑题、其他模式以及不匹配的冻结引用', () => {
  for (const switches of [['T01'], ['--resume', 'T01'], ['--assigned-slot', 'T01'], ['--resume', '--assigned-slot'],
    ['--natural'], ['--baseline'], ['--browser'], ['--protocol', 'legacy'], ['--from-test', 'unused']]) {
    assert.throws(() => parseCaptureArguments(['--live', 'synthetic', '--suite', 'test', ...switches], 8));
  }
  assert.throws(() => parseCaptureArguments(['--offline', 'synthetic', '--suite', 'unknown'], 8));
  assert.throws(() => parseCaptureArguments(['--offline', 'synthetic', '--suite', 'validation', '--from-test', 'offline'], 8));
  assert.throws(() => parseCaptureArguments(['--live', 'synthetic', '--suite', 'validation'], 8));
  assert.throws(() => parseCaptureArguments(['--live', 'Synthetic', '--suite', 'validation', '--from-test', 'synthetic'], 8));
});

test('泄漏检查识别完整的预登记文本答案和换行转义，不匹配通用单位', () => {
  const question = '请抄写登记样例。';
  const exactText = '登记样例\n本轮试验结束';
  const steps = [{ expect: { exactText, metrics: [{ label: '读数', value: 1, unit: '秒' }] } }];
  const hasMaterial = createEvaluationMaterialCheck([{ question, steps }, { question: '请输入样本。', expected: '旧题完整答案' }]);
  assert.equal(hasMaterial(question), true);
  assert.equal(hasMaterial(`示例：${exactText}`), true);
  assert.equal(hasMaterial(JSON.stringify({ example: exactText })), true);
  assert.equal(hasMaterial(JSON.stringify(steps)), true);
  assert.equal(hasMaterial('旧题完整答案'), true);
  assert.equal(hasMaterial('读数以秒为单位。'), false);
});

test('独立采集复用本机修复开关，并保留设置的主生成及修复预算', async () => {
  const { overrides } = parseCaptureArguments(['--live', 'synthetic', '--suite', 'test', '--repair-effort', 'high'], 8);
  const apiKey = 'synthetic-canary-not-a-key';
  const off = await resolveCaptureConfig(async model => ({ enabled: true, model, apiKey }), overrides, true, Boolean,
    { repairOptional: true });
  assert.equal(publicCaptureConfig(off, overrides.effort).repair, null);
  const settings = await resolveCaptureConfig(async model => ({ enabled: true, model, apiKey, timeoutMs: 800,
    maxOutputTokens: 900, repair: { model: 'configured', timeoutMs: 100, maxOutputTokens: 200, maxRequests: 2, maxTargets: 3 },
  }), overrides, true, Boolean, { repairOptional: true });
  assert.deepEqual(publicCaptureConfig(settings, overrides.effort), { model: 'gpt-6-luna', reasoningEffort: 'max',
    timeoutMs: 800, sdkTimeoutMs: 800, maxOutputTokens: 900, store: false, maxRetries: 0, sampling: 'provider-default',
    repair: { model: 'gpt-6-luna', reasoningEffort: 'high', timeoutMs: 100, maxOutputTokens: 200, maxRequests: 2, maxTargets: 3 } });
});
