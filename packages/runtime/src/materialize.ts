import { collectionOutputKinds, validateTree, type Diagnostic, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { EngineError, type CollectionOutputKinds, type ExecutionEngine, type OutputValues, type Values } from './engine';
import { readOutputValues } from './output-values';

type MaterializationError = { ok: false; phase: 'evaluation' | 'output' | 'tree'; diagnostic: Diagnostic };
type Evaluated<Result> = { ok: true; outputs: Result } | MaterializationError;
export type MaterializedTree = { ok: true; outputs: OutputValues; tree: UINode };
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

  function visit(node: UINode): unknown {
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
  let raw: unknown;
  try {
    raw = collections !== undefined && Object.keys(collections).length > 0
      ? await engine.evaluate(source, { ...state }, [...outputs], { ...collections })
      : await engine.evaluate(source, { ...state }, [...outputs]);
  } catch (error) {
    if (error instanceof EngineError) {
      const message = new EngineError(error.code).message;
      if (error.code === 'output' || error.code === 'limit') return outputError(message);
      return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message } };
    }
    return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message: '程序求值失败' } };
  }

  const result = readOutputValues(raw, outputs, collections);
  if (result.ok) return result;
  const path = result.name === undefined ? '$.outputs' : `$.outputs[${JSON.stringify(result.name)}]`;
  const message = result.code === 'limit' ? '求值结果超过 64 KiB 上限' : new EngineError('output').message;
  return outputError(message, path);
}

export async function materialize(
  engine: ExecutionEngine,
  program: ProgramSnapshot,
  state: Readonly<Values>,
): Promise<Materialization> {
  const result = await evaluateOutputs(engine, program.source, state, program.outputs, collectionOutputKinds(program));
  if (!result.ok) return result;

  const rendered = validateTree(applyTargets(program, state, result.outputs));
  return rendered.ok
    ? { ok: true, outputs: result.outputs, tree: rendered.tree }
    : { ok: false, phase: 'tree', diagnostic: { ...rendered.error, path: '$.root' + rendered.error.path.slice(1) } };
}
