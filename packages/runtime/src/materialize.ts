import type { Diagnostic, ProgramSnapshot, UINode } from '@iui/protocol';
import { EngineError, type CollectionOutputKinds, type ExecutionEngine, type OutputValues, type Values } from './engine';
import { readOutputValues, readPackedOutputs } from './output-values';
import { getVerifiedWorkerEvaluator } from './worker-engine';
import { readRender, type DynamicBinding, type VisualRecovery } from './render-program';

export type { VisualRecovery } from './render-program';

type MaterializationError = { ok: false; phase: 'evaluation' | 'output' | 'tree'; diagnostic: Diagnostic };
type Evaluated<Result> = { ok: true; outputs: Result } | MaterializationError;
export type MaterializedTree = {
  ok: true; outputs: OutputValues; tree: UINode; bindings: Map<string, DynamicBinding>;
  visualRecoveries: readonly VisualRecovery[]; visualRecoveryCount: number;
};
export type Materialization = MaterializedTree | MaterializationError;
type EvaluationGuard = { active: () => boolean; beforeEvaluate?: () => Diagnostic | undefined };
const inactiveEvaluation: MaterializationError = {
  ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message: '程序试算已失效' },
};

function outputError(message: string, path = '$.outputs'): MaterializationError {
  return { ok: false, phase: 'output', diagnostic: { path, message } };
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
  const message = result.code === 'limit' && collections?.$ui !== 'ui'
    ? '求值结果超过 64 KiB 上限' : new EngineError(result.code).message;
  return outputError(message, path);
}

export async function materialize(
  engine: ExecutionEngine,
  program: ProgramSnapshot,
  state: Readonly<Values>,
  prior: ReadonlyMap<string, DynamicBinding>,
  nextEvent: () => string,
  recoverAppearance: boolean,
  guard?: EvaluationGuard,
): Promise<Materialization> {
  if (guard?.active() === false) return inactiveEvaluation;
  const blocked = guard?.beforeEvaluate?.();
  if (blocked) return { ok: false, phase: 'evaluation', diagnostic: blocked };
  const result = await evaluateOutputs(engine, program.source, state,
    [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' });
  if (guard?.active() === false) return inactiveEvaluation;
  if (!result.ok) return result;

  const outputs: OutputValues = Object.create(null);
  for (const name of program.outputs) outputs[name] = result.outputs[name];
  const rendered = readRender(program, state, result.outputs.$ui, prior, nextEvent, recoverAppearance);
  return rendered.ok ? { ...rendered, outputs } : rendered;
}
