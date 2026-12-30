import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, readBatch } from '../live/batch-paths.mjs';
import { generalizationCases } from '../live/generalization/cases.mjs';
import { EvaluationFailure } from '../live/evidence.mjs';

// 只复用开发题。交替先后顺序，避免某一组总是先发送。
const ids = ['G06R1', 'G07R1', 'G18R1', 'G28R1'];
export const cases = Object.freeze(ids.map(id => {
  const item = generalizationCases.find(candidate => candidate.id === id);
  if (!item || item.holdout) throw new EvaluationFailure('上下文实验必须使用公开开发题。');
  return item;
}));

export function order(includeIndex = false) {
  const arms = includeIndex ? ['full', 'lookup', 'index'] : ['full', 'lookup'];
  return cases.flatMap(({ id }, i) =>
    arms.map((_, j) => ({ id, arm: arms[(i + j) % arms.length] })));
}

export function commonConditions({ arm, started, instructionsHash, formatHash, experimentId, ...common }) {
  return common;
}

// 另一组可能尚未发送第一题。每次调用之前，先核对所有已有组的有效配置。
export function contextIdentity(run, conditions, workspace = process.cwd()) {
  const suffix = '-' + conditions.arm;
  if (!run.endsWith(suffix)) throw new EvaluationFailure('上下文评测批次和策略不符。');
  const prefix = run.slice(0, -suffix.length);
  assertBatchName(prefix);
  const parent = dirname(readBatch(prefix + '-full', workspace));
  const expected = commonConditions({ ...conditions, slots: ids });
  let sharedId;
  for (const arm of ['full', 'lookup', 'index']) {
    const name = prefix + '-' + arm;
    if (!existsSync(join(parent, name))) continue;
    const manifest = batchFile(readBatch(name, workspace), 'manifest.json');
    if (!existsSync(manifest)) continue;
    const saved = JSON.parse(readFileSync(manifest, 'utf8'));
    if (saved.arm !== arm || typeof saved.experimentId !== 'string' || !saved.experimentId ||
        (sharedId && sharedId !== saved.experimentId) || !isDeepStrictEqual(commonConditions(saved), expected)) {
      throw new EvaluationFailure('上下文实验的批次、配置或代码已变化。未发出请求。');
    }
    sharedId = saved.experimentId;
  }
  if (!sharedId && conditions.arm !== 'full') throw new EvaluationFailure('请先登记完整目录对照。');
  return sharedId ?? randomUUID();
}

// 对照组只改变组件资料和查阅入口。完整目录复用工具本身的契约及示例选择。
export function contextFor(arm, discovery, components) {
  if (!['lookup', 'index', 'full'].includes(arm)) throw new EvaluationFailure('未知的组件资料策略。');
  const lookup = arm === 'lookup';
  const base = discovery.buildGenerationInstructions('cfg', lookup);
  const instructions = arm === 'full'
    ? base + '\n\n组件详表\n' + discovery.lookupContent(components, 'cfg')
    : base;
  return { arm, instructions, format: discovery.generationFormat('cfg', lookup) };
}
