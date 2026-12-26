import { validateTree, type Diagnostic, type ProgramSnapshot, type Scalar, type UINode } from '@iui/protocol';
import { EngineError, type ExecutionEngine, type Values } from './engine';

type MaterializationError = { ok: false; phase: 'evaluation' | 'output' | 'tree'; diagnostic: Diagnostic };
export type MaterializedTree = { ok: true; outputs: Values; tree: UINode };
export type Materialization = MaterializedTree | MaterializationError;

const outputBudget = 64 * 1024;

export function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function outputError(message: string, path = '$.outputs'): MaterializationError {
  return { ok: false, phase: 'output', diagnostic: { path, message } };
}

function readOutputs(value: unknown, names: readonly string[]): { ok: true; outputs: Values } | MaterializationError {
  if (typeof value !== 'object' || value === null) return outputError('求值结果必须是普通对象');

  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return outputError('求值结果必须是普通对象');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const outputs: Values = Object.create(null);
    let stringUnits = 0;

    for (const name of names) {
      const descriptor = Object.hasOwn(descriptors, name) ? descriptors[name] : undefined;
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') || !isScalar(descriptor.value)) {
        return outputError('必须返回已声明的标量输出', `$.outputs[${JSON.stringify(name)}]`);
      }
      const scalar: Scalar = descriptor.value;
      if (typeof scalar === 'string') stringUnits += scalar.length;
      if (stringUnits > outputBudget) return outputError('求值结果超过 64 KiB 上限');
      outputs[name] = scalar;
    }

    if (Reflect.ownKeys(descriptors).length !== names.length) return outputError('求值结果包含未声明的字段');
    if (new TextEncoder().encode(JSON.stringify(outputs)).byteLength > outputBudget) {
      return outputError('求值结果超过 64 KiB 上限');
    }
    return { ok: true, outputs };
  } catch {
    return outputError('无法读取求值结果的数据属性');
  }
}

function applyTargets(program: ProgramSnapshot, state: Readonly<Values>, outputs: Readonly<Values>) {
  const overrides = new Map<string, Values>();
  for (const target of program.targets) {
    const properties: Values = overrides.get(target.nodeId) ?? Object.create(null);
    properties[target.prop] = target.state === undefined ? outputs[target.output] : state[target.state];
    overrides.set(target.nodeId, properties);
  }

  function visit(node: UINode): unknown {
    const mapped = { id: node.id, type: node.type, props: { ...node.props, ...overrides.get(node.id) } };
    return node.children === undefined ? mapped : { ...mapped, children: node.children.map(visit) };
  }

  return visit(program.root);
}

export async function evaluateOutputs(
  engine: ExecutionEngine,
  source: string,
  state: Readonly<Values>,
  outputs: readonly string[],
): Promise<ReturnType<typeof readOutputs>> {
  let raw: unknown;
  try {
    raw = await engine.evaluate(source, { ...state }, [...outputs]);
  } catch (error) {
    if (error instanceof EngineError) {
      const message = new EngineError(error.code).message;
      if (error.code === 'output' || error.code === 'limit') return outputError(message);
      return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message } };
    }
    return { ok: false, phase: 'evaluation', diagnostic: { path: '$.source', message: '程序求值失败' } };
  }

  return readOutputs(raw, outputs);
}

export async function materialize(
  engine: ExecutionEngine,
  program: ProgramSnapshot,
  state: Readonly<Values>,
): Promise<Materialization> {
  const result = await evaluateOutputs(engine, program.source, state, program.outputs);
  if (!result.ok) return result;

  const rendered = validateTree(applyTargets(program, state, result.outputs));
  return rendered.ok
    ? { ok: true, outputs: result.outputs, tree: rendered.tree }
    : { ok: false, phase: 'tree', diagnostic: { ...rendered.error, path: '$.root' + rendered.error.path.slice(1) } };
}
