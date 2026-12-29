import {
  collectionOutputKinds, componentMetadata, normalizeVisualValue, validateTree,
  type Diagnostic, type ProgramSnapshot, type UINode,
} from '@iui/protocol';
import { EngineError, type CollectionOutputKinds, type ExecutionEngine, type OutputValues, type Values } from './engine';
import { isScalar, readOutputValues, readPackedOutputs } from './output-values';
import { ViewError, viewBuilder, type Draft, type ViewBinding } from './dynamic-views';
import { getVerifiedWorkerEvaluator } from './worker-engine';

type MaterializationError = { ok: false; phase: 'evaluation' | 'output' | 'tree'; diagnostic: Diagnostic };
type Evaluated<Result> = { ok: true; outputs: Result } | MaterializationError;
type EvaluatedProps = Map<Draft, { names: readonly string[]; fromView?: true }>;
export type VisualRecovery = Readonly<{
  /** 动态节点使用结果树路径，避免记录包含求值数据的列表键。 */
  nodeId: string;
  component: UINode['type'];
  prop: string;
  code: NonNullable<ReturnType<typeof normalizeVisualValue>>['code'];
}>;
type VisualRecoveries = { visualRecoveries: readonly VisualRecovery[]; visualRecoveryCount: number };
export type MaterializedTree = VisualRecoveries & {
  ok: true; outputs: OutputValues; tree: UINode; bindings: Map<string, ViewBinding>;
};
export type Materialization = MaterializedTree | MaterializationError;
type EvaluationGuard = { active: () => boolean; beforeEvaluate?: () => Diagnostic | undefined };
const inactiveEvaluation: MaterializationError = {
  ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message: '程序试算已失效' },
};
const maxVisualRecoveries = 64;
const maxRecoveryNodeIdLength = 128;
const noVisualRecoveries: VisualRecoveries = { visualRecoveries: Object.freeze([]), visualRecoveryCount: 0 };

function outputError(message: string, path = '$.outputs'): MaterializationError {
  return { ok: false, phase: 'output', diagnostic: { path, message } };
}

function applyTargets(
  program: ProgramSnapshot, state: Readonly<Values>, outputs: Readonly<OutputValues>, evaluated?: EvaluatedProps,
) {
  const overrides = new Map<string, OutputValues>();
  for (const target of program.targets) {
    const properties: OutputValues = overrides.get(target.nodeId) ?? Object.create(null);
    properties[target.prop] = target.state === undefined ? outputs[target.output] : state[target.state];
    overrides.set(target.nodeId, properties);
  }

  function visit(node: UINode): Draft {
    const changes = overrides.get(node.id);
    const props: Record<string, unknown> = { ...node.props, ...changes };
    const mapped: Draft = { id: node.id, type: node.type, props };
    if (changes !== undefined) evaluated?.set(mapped, { names: Object.keys(changes) });
    // 模板与输出已校验。只为激活的分支构造当前视图，重新显示时从原模板完整生成。
    if (node.children !== undefined) {
      mapped.children = node.type === 'Show' && props.when === false ? [] : node.children.map(visit);
    }
    return mapped;
  }

  return visit(program.root);
}

function recoverVisualProps(root: Draft, evaluated: EvaluatedProps): VisualRecoveries {
  const visualRecoveries: VisualRecovery[] = [];
  let visualRecoveryCount = 0;

  function visit(node: Draft, path: string) {
    const { fields } = componentMetadata[node.type];
    const targets = evaluated.get(node);
    for (const prop of targets?.names ?? []) {
      const field = fields[prop];
      const value = node.props[prop];
      if (!field.recovery || !isScalar(value)) continue;
      const recovery = normalizeVisualValue(field, value);
      if (recovery === undefined) continue;
      const replacement = recovery.code === 'visual.omit' ? field.defaultValue : recovery.value;
      if (replacement === undefined) delete node.props[prop];
      else node.props[prop] = replacement;
      visualRecoveryCount++;
      if (visualRecoveries.length < maxVisualRecoveries) {
        const nodeId = targets?.fromView || node.id.length > maxRecoveryNodeIdLength ? path : node.id;
        visualRecoveries.push({ nodeId, component: node.type, prop, code: recovery.code });
      }
    }
    node.children?.forEach((child, index) => visit(child, `${path}.children[${index}]`));
  }

  visit(root, '$.root');
  return { visualRecoveries, visualRecoveryCount };
}

export function evaluateOutputs(
  engine: ExecutionEngine,
  source: string,
  state: Readonly<Values>,
  outputs: readonly string[],
): Promise<Evaluated<Values>>;
export function evaluateOutputs(
  engine: ExecutionEngine,
  source: string,
  state: Readonly<Values>,
  outputs: readonly string[],
  collections: CollectionOutputKinds,
): Promise<Evaluated<OutputValues>>;
export async function evaluateOutputs(
  engine: ExecutionEngine,
  source: string,
  state: Readonly<Values>,
  outputs: readonly string[],
  collections?: CollectionOutputKinds,
): Promise<Evaluated<OutputValues>> {
  let result: ReturnType<typeof readOutputValues>;
  try {
    const kinds = collections && Object.keys(collections).length ? { ...collections } : undefined;
    if (engine.evaluatePacked) {
      const json = await engine.evaluatePacked(source, { ...state }, [...outputs], kinds);
      result = readPackedOutputs(json, outputs, collections);
    } else {
      const evaluate = engine.evaluate;
      const verified = getVerifiedWorkerEvaluator(engine, evaluate);
      if (verified) return { ok: true, outputs: await verified(source, { ...state }, [...outputs], kinds) };
      const raw = kinds
        ? await evaluate.call(engine, source, { ...state }, [...outputs], kinds)
        : await evaluate.call(engine, source, { ...state }, [...outputs]);
      result = readOutputValues(raw, outputs, collections);
    }
  } catch (error) {
    if (error instanceof EngineError) {
      const message = new EngineError(error.code).message;
      if (error.code === 'output' || error.code === 'limit') return outputError(message);
      return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message } };
    }
    return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message: '程序求值失败' } };
  }

  if (result.ok) return result;
  const path = result.name === undefined ? '$.outputs' : `$.outputs[${JSON.stringify(result.name)}]`;
  const message = result.code === 'limit' ? '求值结果超过 64 KiB 上限' : new EngineError('output').message;
  return outputError(message, path);
}

export async function materialize(
  engine: ExecutionEngine,
  program: ProgramSnapshot,
  state: Readonly<Values>,
  prior: ReadonlyMap<string, ViewBinding>,
  nextEvent: () => string,
  recoverAppearance: boolean,
  guard?: EvaluationGuard,
): Promise<Materialization> {
  if (guard?.active() === false) return inactiveEvaluation;
  const blocked = guard?.beforeEvaluate?.();
  if (blocked) return { ok: false, phase: 'evaluation', diagnostic: blocked };
  const result = await evaluateOutputs(engine, program.source, state, program.outputs, collectionOutputKinds(program));
  if (guard?.active() === false) return inactiveEvaluation;
  if (!result.ok) return result;

  const evaluated: EvaluatedProps | undefined = recoverAppearance ? new Map() : undefined;
  const root = applyTargets(program, state, result.outputs, evaluated);
  const trackProps = evaluated && ((node: Draft, names: readonly string[]) => {
    evaluated.set(node, { names, fromView: true });
  });
  const builder = program.views?.length ? viewBuilder(root, prior, nextEvent, trackProps) : undefined;
  for (const view of program.views ?? []) {
    if (!builder?.visible(view)) continue;
    const blocked = guard?.beforeEvaluate?.();
    if (blocked) return { ok: false, phase: 'evaluation', diagnostic: blocked };
    const value = await evaluateOutputs(engine, view.source, state, ['view'], { view: 'data' });
    if (guard?.active() === false) return inactiveEvaluation;
    if (!value.ok) return value;
    try {
      builder.add(view, value.outputs.view);
    } catch (error) {
      if (!(error instanceof ViewError)) throw error;
      return { ok: false, phase: 'tree', diagnostic: { path: '$.views', nodeId: view.parentId, message: error.message } };
    }
  }
  builder?.finish();
  const recovery = evaluated?.size ? recoverVisualProps(root, evaluated) : noVisualRecoveries;
  const rendered = validateTree(root);
  return rendered.ok
    ? { ok: true, outputs: result.outputs, tree: rendered.tree, bindings: builder?.bindings ?? new Map(), ...recovery }
    : { ok: false, phase: 'tree', diagnostic: { ...rendered.error, path: '$.root' + rendered.error.path.slice(1) } };
}
