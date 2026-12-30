import { EvaluationFailure } from './evidence.mjs';
import { loadEvaluationConfig } from '../evaluation/config.mjs';

const optionFields = new Map([
  ['--model', 'model'], ['--effort', 'effort'], ['--repair-model', 'repairModel'],
  ['--repair-effort', 'repairEffort'], ['--timeout-ms', 'timeoutMs'],
]);

function suiteDefaults(readConfig, primaryOnly) {
  try {
    const { generation, repair } = readConfig();
    return { model: generation.model, effort: generation.effort,
      ...(!primaryOnly && { repairModel: repair.model, repairEffort: repair.effort }) };
  } catch {
    throw new ValidationPreflightFailure('独立评测配置无效。请检查 tests/evaluation/config.yaml 中的模型和档位。');
  }
}

export class ValidationPreflightFailure extends EvaluationFailure {}

export const captureUsage = '用法：node tests/live/run.mjs --offline|--live <批次名> --protocol cfg|legacy|json [--natural] [--browser] <题号...>。'
  + '真实评测可指定 --model、--effort、--repair-model、--repair-effort、--timeout-ms。'
  + '非浏览器模式可加 --workers 3。泛化基线：--protocol cfg --baseline [--resume] [G01R1 ...]。'
  + '独立评测：--suite test|validation [--resume]，默认 C 协议，真实验证须加 --from-test <测试批次名>。';

export function parseCaptureArguments([mode, run, ...args], limit, readConfig = loadEvaluationConfig) {
  const live = mode === '--live';
  const values = new Map();
  const flags = new Set();
  const requestedIds = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (optionFields.has(arg) || ['--protocol', '--workers', '--suite', '--from-test', '--context'].includes(arg)) {
      const value = args[++i];
      if (!value || value.startsWith('--') || values.has(arg)) throw new Error(captureUsage);
      values.set(arg, value);
    } else if (['--baseline', '--resume', '--assigned-slot', '--natural', '--browser'].includes(arg)) {
      if (flags.has(arg)) throw new Error(captureUsage);
      flags.add(arg);
    } else if (arg.startsWith('--')) throw new Error(captureUsage);
    else requestedIds.push(arg);
  }
  const suite = values.get('--suite');
  const fromTest = values.get('--from-test');
  const arm = values.get('--context');
  const protocol = values.get('--protocol') ?? ((suite || arm) && 'cfg');
  const assigned = flags.has('--assigned-slot');
  const workerArg = values.get('--workers') ?? (suite && !assigned ? '3' : '1');
  const workers = /^[1-9]\d*$/u.test(workerArg) ? Number(workerArg) : 0;
  const baseline = flags.has('--baseline');
  const resume = flags.has('--resume');
  const natural = flags.has('--natural');
  const withBrowser = flags.has('--browser');
  const overrideFlags = [...values].filter(([key]) => optionFields.has(key));
  const overrides = { ...(live && (suite || arm) && suiteDefaults(readConfig, !!arm)),
    ...Object.fromEntries(overrideFlags.map(([key, value]) => [optionFields.get(key), value])) };
  const repairMode = baseline || natural || !!suite;
  const bound = baseline || !!suite || !!arm || overrideFlags.length > 0;
  const needsTest = live && suite === 'validation';
  if (needsTest && !fromTest) throw new ValidationPreflightFailure('真实验证须用 --from-test 指定已冻结的测试批次。');
  if ((!live && mode !== '--offline') || !run || !['cfg', 'legacy', 'json'].includes(protocol) ||
      !workers || workers > limit || (!live && overrideFlags.length) || (!repairMode && (overrides.repairModel || overrides.repairEffort)) ||
      (arm && (!live || !['full', 'index', 'lookup'].includes(arm) || protocol !== 'cfg' || suite || baseline ||
        assigned || natural || withBrowser || workers !== 1 || requestedIds.length !== 1)) ||
      (withBrowser && (workers !== 1 || baseline)) || (baseline && (natural || protocol !== 'cfg')) ||
      (suite && (!['test', 'validation'].includes(suite) || protocol !== 'cfg' || baseline || natural || withBrowser ||
        (!assigned && requestedIds.length))) ||
      (needsTest ? run.toLowerCase() === fromTest.toLowerCase() : fromTest !== undefined) ||
      (resume && !bound) || (assigned && (!resume || workers !== 1 || requestedIds.length !== 1)) ||
      (!baseline && !suite && !resume && !requestedIds.length) || new Set(requestedIds).size !== requestedIds.length ||
      (withBrowser && requestedIds.some(id => !['TEMP', 'FILTER', 'LAB'].includes(id)))) throw new Error(captureUsage);
  if (overrides.timeoutMs !== undefined) {
    if (!/^[1-9]\d*$/u.test(overrides.timeoutMs) || Number(overrides.timeoutMs) > 2_147_483_647) throw new Error(captureUsage);
    overrides.timeoutMs = Number(overrides.timeoutMs);
  }
  return { mode, run, live, protocol, workers, baseline, resume, assigned, natural, withBrowser, repairMode, bound,
    suite, fromTest, ...(arm && { arm }), requestedIds, overrides, overrideArgs: overrideFlags.flat() };
}

export function createEvaluationMaterialCheck(cases) {
  const markers = cases.flatMap(({ question, expected, steps }) => [question, expected, steps && JSON.stringify(steps),
    ...(steps?.map(step => step.expect?.exactText) ?? []),
  ]).filter(value => typeof value === 'string' && value.length > 0);
  const needles = [...new Set(markers.flatMap(marker => [marker, JSON.stringify(marker).slice(1, -1)]))];
  return text => typeof text === 'string' && needles.some(needle => text.includes(needle));
}

export function validateCaptureOverrides(options, isModelId, isReasoningEffort) {
  for (const model of [options.model, options.repairModel]) {
    if (model !== undefined && !isModelId(model)) throw new EvaluationFailure('请提供本机已登记的有效模型 ID。');
  }
  for (const effort of [options.effort, options.repairEffort]) {
    if (effort !== undefined && !isReasoningEffort(effort)) throw new EvaluationFailure('推理档位须为 low、medium、high、xhigh 或 max。');
  }
}

export async function resolveCaptureConfig(readModelConfig, overrides, repairMode, isModelId, { repairOptional = false } = {}) {
  const settings = await readModelConfig(overrides.model);
  if (!settings.enabled || !settings.apiKey || !isModelId(settings.model) || settings.model.includes(settings.apiKey) ||
      (overrides.model !== undefined && settings.model !== overrides.model)) {
    throw new EvaluationFailure('真实评测要求本机密钥和已登记的主模型。');
  }
  if (repairMode && !repairOptional && !settings.repair) throw new EvaluationFailure('修复评测要求在本机设置中开启修复。');
  if (!repairMode && settings.repair) throw new EvaluationFailure('首次生成对照要求关闭模型修复。修复评测请使用 --natural。');
  let repair = settings.repair;
  if (repair) {
    const model = overrides.repairModel ?? repair.model;
    if (!isModelId(model) || model.includes(settings.apiKey)) {
      throw new EvaluationFailure('修复评测要求选择本机已登记的修复模型。');
    }
    if (model !== settings.model) {
      const selected = await readModelConfig(model);
      if (!selected.enabled || selected.model !== model) throw new EvaluationFailure('修复评测要求选择本机已登记的修复模型。');
    }
    repair = { ...repair, model, reasoningEffort: overrides.repairEffort ?? repair.reasoningEffort };
  }
  return { ...settings, repair, timeoutMs: overrides.timeoutMs ?? settings.timeoutMs };
}

export function publicCaptureConfig(settings, effort) {
  const { repair } = settings;
  return {
    model: settings.model, reasoningEffort: effort ?? null, timeoutMs: settings.timeoutMs ?? null,
    sdkTimeoutMs: settings.timeoutMs ?? null, maxOutputTokens: settings.maxOutputTokens ?? null,
    store: false, maxRetries: 0, sampling: 'provider-default',
    repair: repair ? { model: repair.model, reasoningEffort: repair.reasoningEffort ?? null,
      timeoutMs: repair.timeoutMs ?? null, maxOutputTokens: repair.maxOutputTokens ?? null,
      maxTargets: repair.maxTargets, maxRequests: repair.maxRequests ?? 1 } : null,
  };
}
