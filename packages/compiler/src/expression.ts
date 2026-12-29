import { generate } from '@babel/generator';
import * as t from '@babel/types';
import {
  isReservedStateName, isStateValue, maxStateBytes, maxStateDepth, maxStateEntries, reservedStateNames,
  type DynamicView, type StateValue,
} from '@iui/protocol';
import { CompileLimitError, DeclarationConflictError } from './diagnostic';
import { compileDynamicView } from './dynamic-view';
import { checkEventCallback, checkExpressionBudget, fail, stateLiteral } from './expression-rules';
import { auditNative } from './native-policy';

type ScriptOptions = { auditMissing?: ReadonlySet<t.Identifier>; reservedChecks?: number };
type EventBinding = { state: string; action?: { source: string; writes: string[] } };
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

function returnValues(outputs: ReadonlyMap<string, string>): string {
  return 'return {' + Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]:(${code})`).join(',') + '};';
}

/** 编译器仅识别 UI 状态、输出和事件边界。模型脚本在 QuickJS 里按原生 JS 运行。 */
export class ScriptScope {
  readonly states = new Map<string, StateValue>();
  readonly #names = new Set<string>();
  readonly #setters = new Map<string, string>();
  readonly #blocks: string[] = [];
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
    view?: (node: t.JSXElement) => void;
    events?: ReadonlyMap<t.Expression, { writes: Set<string>; directState?: string }>;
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
        // setter 仅在授权的事件入口中创建，普通求值期间没有写入通道。
        return t.variableDeclarator(t.identifier(hook.name),
          t.memberExpression(t.identifier('$iuiState'), t.stringLiteral(hook.name), true));
      });
      return { ...statement, declarations };
    });
    const declarations = this.#audit(body, { hooks, declared: bindings, setters });
    for (const name of bindings) {
      if (!this.declares(name)) continue;
      const statement = declarations?.[name]?.path.getStatementParent()?.node;
      if (!statement?.loc || statement.start == null || statement.end == null) {
        fail(body[0], '同一作用域不能重复声明变量');
      }
      throw new DeclarationConflictError(statement.start, statement.end, statement.loc.start.line, statement.loc.start.column + 1);
    }
    for (const hook of states) {
      this.states.set(hook.name, hook.initial);
      this.#setters.set(hook.setter, hook.name);
    }
    for (const name of bindings) if (!this.#setters.has(name)) this.#names.add(name);
    this.#blocks.push(emit(t.program(program)));
  }

  auditExpression(node: t.Expression) {
    this.#audit([t.expressionStatement(node)]);
  }

  expression(node: t.Expression): string {
    this.auditExpression(node);
    return emit(node);
  }

  source(outputs: ReadonlyMap<string, string>): string {
    if (!this.#blocks.length) return returnValues(outputs);
    return ['return (($iuiState) => {', ...this.#blocks, returnValues(outputs), '})(state);'].join('\n');
  }

  #setterBridge(writes: ReadonlySet<string>): string {
    for (const name of writes) if (typeof this.states.get(name) === 'object') return dataSetterBridge;
    return scalarSetterBridge;
  }

  view(node: t.Expression, id: string, parentId: string, index: number): DynamicView {
    const view = compileDynamicView(node, (onElement, events) => {
      this.#audit([t.expressionStatement(node)], { view: onElement, events });
    });
    const bridge = [...this.#setters].filter(([, state]) => view.writes.has(state)).map(([setter, state]) =>
      `const ${setter} = change => $iuiWrite(${JSON.stringify(state)}, change);`);
    const source = [bridge.length ? this.#setterBridge(view.writes) : '', ...view.setup,
      'return (($iuiState) => {', ...this.#blocks, ...bridge,
      `return $iuiResolve(${emit(view.node)});`, '})(state);'].join('\n');
    return { id, parentId, index, source, templates: view.templates };
  }

  action(node: t.Expression, controlState?: string): EventBinding {
    if (t.isIdentifier(node)) {
      const state = this.#setters.get(node.name);
      if (!state || state !== controlState) fail(node, '直接 setter 必须对应控件绑定的状态');
      return { state };
    }
    checkEventCallback(node, controlState !== undefined);
    const allowed = new Set<string>();
    this.#audit([t.expressionStatement(node)], { writes: allowed });
    const writes = [...allowed];
    if (!writes.length) fail(node, '事件回调必须调用至少一个已声明的 setter');
    const state = controlState ?? writes[0];
    if (!allowed.has(state)) fail(node, '事件回调必须写入控件绑定的状态');

    const drafts = new Map<string, string>();
    const bridge: string[] = [];
    for (const [setter, key] of this.#setters) {
      if (!allowed.has(key)) continue;
      const draft = '$iuiValue' + drafts.size;
      drafts.set(key, draft);
      bridge.push(`let ${draft} = $iuiState[${JSON.stringify(key)}];`,
        `const ${setter} = change => { ${draft} = $iuiUpdate(${draft}, change); };`);
    }
    const invoke = `(${emit(node)})(${controlState ? '$iuiState.$event' : ''});`;
    const source = [this.#setterBridge(allowed), 'return (($iuiState) => {', ...this.#blocks, ...bridge,
      invoke, returnValues(drafts), '})(state);'].join('\n');
    return { state, action: { source, writes } };
  }
}
