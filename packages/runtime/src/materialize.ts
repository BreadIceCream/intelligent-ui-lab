import { collectionOutputKinds, validateTree, type Diagnostic, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { EngineError, type CollectionOutputKinds, type ExecutionEngine, type OutputValues, type Values } from './engine';
import { readOutputValues, readPackedOutputs } from './output-values';
import { ViewError, viewBuilder, type Draft, type ViewBinding } from './dynamic-views';

type MaterializationError = { ok: false; phase: 'evaluation' | 'output' | 'tree'; diagnostic: Diagnostic };
type Evaluated<Result> = { ok: true; outputs: Result } | MaterializationError;
export type MaterializedTree = { ok: true; outputs: OutputValues; tree: UINode; bindings: Map<string, ViewBinding> };
export type Materialization = MaterializedTree | MaterializationError;

function outputError(message: string, path = '$.outputs'): MaterializationError {
  return { ok: false, phase: 'output', diagnostic: { path, message } };
}

function applyTargets(program: ProgramSnapshot, state: Readonly<Values>, outputs: Readonly<OutputValues>) {
  const overrides = new Map<string, OutputValues>();
  for (const target of program.targets) {
    const properties: OutputValues = overrides.get(target.nodeId) ?? Object.create(null);
    properties[target.prop] = target.state === undefined ? outputs[target.output] : state[target.state];
    overrides.set(target.nodeId, properties);
  }

  function visit(node: UINode): Draft {
    const props: Record<string, unknown> = { ...node.props, ...overrides.get(node.id) };
    const mapped = { id: node.id, type: node.type, props };
    // 模板与输出已校验。只为激活的分支构造当前视图，重新显示时从原模板完整生成。
    if (node.type === 'Show' && props.when === false) return { ...mapped, children: [] };
    return node.children === undefined ? mapped : { ...mapped, children: node.children.map(visit) };
  }

  return visit(program.root);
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
      const raw = kinds
        ? await engine.evaluate(source, { ...state }, [...outputs], kinds)
        : await engine.evaluate(source, { ...state }, [...outputs]);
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
): Promise<Materialization> {
  const result = await evaluateOutputs(engine, program.source, state, program.outputs, collectionOutputKinds(program));
  if (!result.ok) return result;

  const root = applyTargets(program, state, result.outputs);
  const builder = program.views?.length ? viewBuilder(root, prior, nextEvent) : undefined;
  for (const view of program.views ?? []) {
    if (!builder?.visible(view)) continue;
    const value = await evaluateOutputs(engine, view.source, state, ['view'], { view: 'data' });
    if (!value.ok) return value;
    try {
      builder.add(view, value.outputs.view);
    } catch (error) {
      if (!(error instanceof ViewError)) throw error;
      return { ok: false, phase: 'tree', diagnostic: { path: '$.views', nodeId: view.parentId, message: error.message } };
    }
  }
  builder?.finish();
  const rendered = validateTree(root);
  return rendered.ok
    ? { ok: true, outputs: result.outputs, tree: rendered.tree, bindings: builder?.bindings ?? new Map() }
    : { ok: false, phase: 'tree', diagnostic: { ...rendered.error, path: '$.root' + rendered.error.path.slice(1) } };
}
