import { generate } from '@babel/generator';
import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import {
  isReservedStateName, isStateValue, maxStateBytes, maxStateDepth, maxStateEntries, reservedStateNames,
  type DynamicView, type ProgramPlan, type StateValue, type ViewTemplate,
} from '@iui/protocol';
import { checkHandler, checkSetterKind, type ControlKind } from './control-binding';
import { CompileLimitError, DeclarationConflictError } from './diagnostic';
import { compileDynamicView } from './dynamic-view';
import { checkExpressionBudget, fail, stateLiteral } from './expression-rules';
import { maxTemplateNodes } from './identity';
import { auditNative } from './native-policy';
import { compileRender, renderSetup } from './render-program';

type ScriptOptions = { auditMissing?: ReadonlySet<t.Identifier>; reservedChecks?: number };
type EventBinding = { state: string; action?: { source: string; writes: string[]; transaction: true } };
type Hook = { name: string; setter: string; initial: StateValue };

function emit(node: t.Node): string {
  return generate(node, { comments: false, concise: true, jsescOption: { minimal: true } }).code;
}

// 状态初值要进入跨版本协议。普通 JS 初始化、解构与执行顺序完全交给客体。
function readHook(id: t.Node, init: t.CallExpression): Hook {
  const [state, setter] = t.isArrayPattern(id) ? id.elements : [];
  if (!t.isArrayPattern(id) || id.elements.length !== 2 || !t.isIdentifier(state) || !t.isIdentifier(setter) ||
      init.arguments.length !== 1) fail(id, '状态声明需要 const [状态, setter] = useState(字面量)');
  if (isReservedStateName(state.name)) fail(state, '不能使用保留的状态名');
  const initial = stateLiteral(init.arguments[0], init);
  if (!isStateValue(initial)) fail(init, '状态初值超出数据上限', CompileLimitError);
  return { name: state.name, setter: setter.name, initial };
}

const scalarSetterBridge = `const $iuiUpdate = (current, change) => {
  const next = typeof change === "function" ? change(current) : change;
  if (typeof next !== typeof current || (typeof next === "number" && !Number.isFinite(next))) {
    throw new TypeError("状态值必须是同类型的有效标量");
  }
  return next;
};`;

const dataSetterBridge = `const $iuiUpdate = (current, change) => {
  const next = typeof change === "function" ? change(current) : change;
  let entries = ${maxStateEntries};
  let bytes = ${maxStateBytes};
  const ancestors = new Set();
  const reserved = ${JSON.stringify(reservedStateNames)};
  function charge(value) {
    if (typeof value === "string" && value.length + 2 > bytes) return false;
    for (const character of JSON.stringify(value)) {
      const point = character.codePointAt(0);
      bytes -= point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
      if (bytes < 0) return false;
    }
    return true;
  }
  function data(value, depth) {
    if (depth > ${maxStateDepth}) return false;
    const kind = typeof value;
    if (kind === "string" || kind === "boolean" || (kind === "number" && Number.isFinite(value))) return charge(value);
    if (value === null || kind !== "object" || ancestors.has(value)) return false;
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    const length = array ? value.length : keys.length;
    entries -= length;
    bytes -= 2 + Math.max(0, length - 1);
    if (entries < 0 || bytes < 0 || (array && keys.length !== length + 1)) return false;
    ancestors.add(value);
    for (let index = 0; index < length; index++) {
      const key = array ? index : keys[index];
      if (!array && (typeof key !== "string" || reserved.includes(key) || !charge(key) || --bytes < 0)) return false;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field || !field.enumerable || !Object.hasOwn(field, "value") || !data(field.value, depth + 1)) return false;
    }
    ancestors.delete(value);
    return true;
  }
  if (typeof next !== typeof current || Array.isArray(next) !== Array.isArray(current) || !data(next, 0)) {
    throw new TypeError("状态值必须是同类型的有效数据");
  }
  return next;
};`;

// 初始化、构造回调与渲染均在事务之外。即使客体捕获违规异常，也不允许部分提交。
const transactionBridge = `let $iuiDrafts, $iuiViolation = false;
function $iuiWrite(name, args) {
  try {
    if (!$iuiDrafts || args.length !== 1) throw new TypeError("非法状态写入");
    const current = Object.hasOwn($iuiDrafts, name) ? $iuiDrafts[name] : state[name];
    $iuiDrafts[name] = $iuiUpdate(current, args[0]);
  } catch (error) {
    $iuiViolation = true;
    throw error;
  }
}
function $iuiDispatch(change, callback) {
  if ($iuiViolation || typeof callback !== "function") throw new TypeError("事件无效");
  const draft = $iuiDrafts = Object.create(null);
  try {
    if (change) callback(state.$event);
    else callback();
    if ($iuiViolation) throw new TypeError("写入失败");
    return { $changes: draft };
  } finally {
    $iuiDrafts = undefined;
  }
}`;

function emitValues(outputs: ReadonlyMap<string, string>): string {
  return '{' + Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]:(${code})`).join(',') + '}';
}

/** 编译器仅识别 UI 状态、输出和事件边界。模型脚本在 QuickJS 里按原生 JS 运行。 */
export class ScriptScope {
  readonly states = new Map<string, StateValue>();
  readonly #names = new Set<string>();
  readonly #setters = new Map<string, string>();
  readonly #blocks: string[] = [];
  readonly #viewTemplates: ViewTemplate[] = [];
  readonly #viewPaths: NodePath<t.JSXElement>[] = [];
  readonly #inlineSites = new Map<string, number>();
  #visited: number;

  constructor(private readonly options: ScriptOptions = {}) {
    this.#visited = options.reservedChecks ?? 0;
  }

  get visitedNodes() { return this.#visited; }

  declares(name: string) { return this.#names.has(name) || this.#setters.has(name); }

  #audit(body: t.Statement[], options: {
    hooks?: ReadonlySet<t.CallExpression>;
    writes?: Set<string>;
    declared?: Set<string>;
    setters?: ReadonlyMap<string, string>;
    view?: (node: t.JSXElement, path: NodePath<t.JSXElement>) => void;
  } = {}) {
    return auditNative(body, {
      names: this.#names, setters: this.#setters, ...options,
      auditMissing: this.options.auditMissing,
      check: (node, depth) => checkExpressionBudget(node, depth, ++this.#visited),
    });
  }

  add(body: t.Statement[]) {
    if (!body.length) return;
    const hooks = new Set<t.CallExpression>();
    const bindings = new Set<string>();
    const states: Hook[] = [];
    const setters = new Map(this.#setters);
    const program = body.map(statement => {
      if (!t.isVariableDeclaration(statement)) return statement;
      const declarations = statement.declarations.map(declaration => {
        const { init, id } = declaration;
        if (!t.isCallExpression(init) || !t.isIdentifier(init.callee, { name: 'useState' })) return declaration;
        if (statement.kind !== 'const') fail(declaration, '状态声明必须使用 const');
        const hook = readHook(id, init);
        hooks.add(init);
        states.push(hook);
        setters.set(hook.setter, hook.name);
        // setter 是可传递的普通值，事务只在运行时派发目标事件期间开放。
        return t.variableDeclarator(t.identifier(hook.name),
          t.memberExpression(t.identifier('$iuiState'), t.stringLiteral(hook.name), true));
      });
      return { ...statement, declarations };
    });
    let declarations: Readonly<Record<string, Binding>> | undefined;
    const compiled = compileDynamicView(t.program(program), view => {
      declarations = this.#audit(body, { hooks, declared: bindings, setters, view });
    }, new Map([...this.states, ...states.map(hook => [hook.name, hook.initial] as const)]), setters, this.#viewTemplates.length);
    for (const name of bindings) {
      if (!this.declares(name)) continue;
      const statement = declarations?.[name]?.path.getStatementParent()?.node;
      if (!statement?.loc || statement.start == null || statement.end == null) {
        fail(body[0], '同一作用域不能重复声明变量', undefined, { code: 'compile.duplicate-declaration' });
      }
      throw new DeclarationConflictError(statement.start, statement.end, statement.loc.start.line, statement.loc.start.column + 1);
    }
    for (const hook of states) {
      this.states.set(hook.name, hook.initial);
      this.#setters.set(hook.setter, hook.name);
    }
    for (const name of bindings) if (!this.#setters.has(name)) this.#names.add(name);
    this.#viewTemplates.push(...compiled.templates);
    this.#viewPaths.push(...compiled.paths);
    this.#blocks.push(emit(compiled.node));
  }

  auditExpression(node: t.Expression) {
    this.#audit([t.expressionStatement(node)]);
  }

  expression(node: t.Expression): string {
    this.auditExpression(node);
    return emit(node);
  }

  source(outputs: ReadonlyMap<string, string>): string {
    const result = 'return ' + emitValues(outputs) + ';';
    if (!this.#blocks.length) return result;
    return ['return (($iuiState) => {', ...this.#blocks, result, '})(state);'].join('\n');
  }

  #prelude() {
    if (!this.#setters.size) return [];
    const structured = [...this.states.values()].some(value => typeof value === 'object');
    return [structured ? dataSetterBridge : scalarSetterBridge, transactionBridge];
  }

  #settersForAnswer() {
    return [...this.#setters].map(([name, key]) =>
      'const ' + name + ' = (...args) => $iuiWrite(' + JSON.stringify(key) + ',args);');
  }

  render(plan: ProgramPlan, outputs: ReadonlyMap<string, string>): string {
    const dynamic = !!plan.views?.length || !!this.#viewTemplates.length;
    return [
      ...this.#prelude(), ...renderSetup(dynamic),
      'return (($iuiState) => {', ...this.#settersForAnswer(), ...this.#blocks,
      'const $iuiValues = ' + emitValues(outputs) + ';',
      'const $iuiUI = ' + compileRender(plan, this.#inlineSites) + ';',
      ...(this.#setters.size ? ['if ($iuiViolation) throw new TypeError("非事件写入");'] : []),
      ...(dynamic ? ['if ($iuiTarget !== undefined) return $iuiRunEvent();'] : []),
      'return { ...$iuiValues, "$ui": $iuiUI };', '})(state);',
    ].join('\n');
  }

  view(node: t.Expression, id: string, parentId: string, index: number, paths?: NodePath<t.JSXElement>[]): DynamicView {
    const view = compileDynamicView(node, element => {
      this.#audit([t.expressionStatement(node)], { view: element });
    }, this.states, this.#setters);
    if (view.templates.length + this.#viewTemplates.length > maxTemplateNodes) {
      fail(node, '动态模板超过节点上限', CompileLimitError);
    }
    paths?.push(...view.paths, ...this.#viewPaths);
    this.#inlineSites.set(id, view.templates.length);
    // 脚本构造的节点句柄只在当前客体有效，出现在哪个容器由实际渲染决定。
    return { id, parentId, index, source: emit(view.node), templates: [...view.templates, ...this.#viewTemplates] };
  }

  action(node: t.Expression, controlState?: string, kind?: ControlKind): EventBinding {
    if (t.isIdentifier(node) && controlState && this.#setters.get(node.name) === controlState) return { state: controlState };
    this.auditExpression(node);
    checkHandler(node, this.#setters);
    const setter = t.isIdentifier(node) ? this.#setters.get(node.name) : undefined;
    if (setter) checkSetterKind(node, this.states.get(setter)!, kind);
    const writes = setter ? [setter] : [...this.states.keys()];
    if (!writes.length) fail(node, '事件需要本回答的状态声明', undefined, { code: 'compile.event-binding' });
    const source = [...this.#prelude(), ...(this.#viewTemplates.length ? renderSetup(true) : []),
      'return (($iuiState) => {', ...this.#settersForAnswer(), ...this.#blocks,
      'return $iuiDispatch(' + Boolean(controlState || kind) + ',(' + emit(node) + '));',
      '})(state);'].join('\n');
    return { state: controlState ?? writes[0], action: { source, writes, transaction: true } };
  }
}
