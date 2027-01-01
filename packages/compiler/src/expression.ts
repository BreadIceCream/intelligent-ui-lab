import { generate } from '@babel/generator';
import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import {
  isReservedStateName, isStateValue, maxStateBytes, maxStateDepth, maxStateEntries, reservedStateNames,
  type DynamicView, type ProgramPlan, type StateValue, type ViewTemplate,
} from '@iui/protocol';
import { controlReader, resolveControlEvent, type ControlKind, type ReadControl } from './control-binding';
import { CompileLimitError, DeclarationConflictError } from './diagnostic';
import { compileDynamicView } from './dynamic-view';
import { checkExpressionBudget, fail, stateLiteral } from './expression-rules';
import { maxTemplateNodes } from './identity';
import { auditNative, inspectExpressionPath, isViewData, type NativeEvent } from './native-policy';
import { compileRender, renderSetup } from './render-program';
import type { EventEffect, EventEffects } from './event-effects';
import { scriptViews } from './script-views';

type ScriptOptions = { auditMissing?: ReadonlySet<t.Identifier>; reservedChecks?: number };
type EventBinding = { state: string; action?: { source: string; writes: string[] } };
type Hook = { name: string; setter: string; initial: StateValue };
type Projection = { expression: t.Expression; kind: ControlKind };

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

function emitValues(outputs: ReadonlyMap<string, string>): string {
  return '{' + Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]:(${code})`).join(',') + '}';
}

/** 编译器仅识别 UI 状态、输出和事件边界。模型脚本在 QuickJS 里按原生 JS 运行。 */
export class ScriptScope {
  readonly states = new Map<string, StateValue>();
  readonly #effects = new Map<string, EventEffect>();
  get eventEffects(): EventEffects { return this.#effects; }
  readonly #names = new Set<string>();
  readonly #setters = new Map<string, string>();
  readonly #definitions = new Map<string, Binding>();
  readonly #readControl = controlReader(this.#definitions, this.states);
  readonly #blocks: string[] = [];
  readonly #viewNames = new Set<string>();
  readonly #viewTemplates: ViewTemplate[] = [];
  readonly #viewPaths: NodePath<t.JSXElement>[] = [];
  readonly #viewWrites = new Set<string>();
  readonly #renderWrites = new Set<string>();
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
    events?: ReadonlyMap<t.Expression, NativeEvent>;
    publishEffects?: (effects: EventEffects) => void;
    reference?: (path: NodePath<t.Identifier>) => void;
  } = {}) {
    const reference = options.reference ?? (path => {
      if (!path.scope.getBinding(path.node.name) && this.#viewNames.has(path.node.name)) {
        fail(path.node, '视图函数只能在容器子表达式中使用');
      }
    });
    return auditNative(body, {
      names: this.#names, effects: this.#effects, setters: this.#setters, ...options, reference,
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
    const views = scriptViews(body, this.#viewNames);
    let effects: EventEffects = new Map();
    let declarations: Readonly<Record<string, Binding>> | undefined;
    let readScriptControl: ReadControl | undefined;
    const compiled = compileDynamicView(t.program(program), (onElement, events) => {
      declarations = this.#audit(body, {
        hooks, declared: bindings, setters, events, reference: views.reference,
        publishEffects: summary => { effects = summary; },
        view: (node, path) => {
          views.element(path);
          onElement(node, path);
        },
      });
    }, (path, kind) => {
      if (!readScriptControl) {
        const definitions = new Map([...this.#definitions, ...Object.entries(path.scope.getProgramParent().bindings)]);
        const initialState = new Map(this.states);
        for (const { name, initial } of states) initialState.set(name, initial);
        readScriptControl = controlReader(definitions, initialState);
      }
      return readScriptControl(path, kind);
    }, this.#viewTemplates.length);
    const viewNames = [...views.names(declarations)];
    for (const name of viewNames) if (effects.has(name)) {
      fail(declarations![name].identifier, '视图函数不能在渲染中调用 setter');
    }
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
    for (const [name, binding] of Object.entries(declarations ?? {})) this.#definitions.set(name, binding);
    for (const [name, effect] of effects) this.#effects.set(name, effect);
    for (const name of viewNames) this.#viewNames.add(name);
    this.#viewTemplates.push(...compiled.templates);
    this.#viewPaths.push(...compiled.paths);
    for (const state of compiled.writes) this.#viewWrites.add(state);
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

  render(plan: ProgramPlan, outputs: ReadonlyMap<string, string>): string {
    const dynamic = !!plan.views?.length;
    const bridge = [...this.#setters].filter(([, state]) => this.#renderWrites.has(state)).map(([setter, state]) =>
      `const ${setter} = change => $iuiWrite(${JSON.stringify(state)}, change);`);
    return [
      ...(bridge.length ? [this.#setterBridge(this.#renderWrites)] : []), ...renderSetup(dynamic),
      'return (($iuiState) => {', ...this.#blocks, ...bridge,
      'const $iuiValues = ' + emitValues(outputs) + ';',
      'const $iuiUI = ' + compileRender(plan, this.#inlineSites) + ';',
      ...(dynamic ? ['if ($iuiTarget !== undefined) return $iuiRunEvent();'] : []),
      'return { ...$iuiValues, "$ui": $iuiUI };', '})(state);',
    ].join('\n');
  }

  #setterBridge(writes: ReadonlySet<string>): string {
    for (const name of writes) if (typeof this.states.get(name) === 'object') return dataSetterBridge;
    return scalarSetterBridge;
  }

  view(node: t.Expression, id: string, parentId: string, index: number, paths?: NodePath<t.JSXElement>[]): DynamicView {
    let usesScriptViews = false;
    const view = compileDynamicView(node, (onElement, events) => {
      this.#audit([t.expressionStatement(node)], {
        view: onElement, events,
        reference: path => {
          const { name } = path.node;
          if (path.scope.getBinding(name) || !this.#viewNames.has(name)) return;
          if (isViewData(path)) fail(path.node, '属性、事件和文本子内容中不能使用视图函数');
          usesScriptViews = true;
        },
      });
    }, this.#readControl);
    if (usesScriptViews && view.templates.length + this.#viewTemplates.length > maxTemplateNodes) {
      fail(node, `动态模板最多 ${maxTemplateNodes} 个节点`, CompileLimitError);
    }
    paths?.push(...view.paths);
    if (usesScriptViews) paths?.push(...this.#viewPaths);
    const templates = usesScriptViews ? [...view.templates, ...this.#viewTemplates] : view.templates;
    for (const state of view.writes) this.#renderWrites.add(state);
    if (usesScriptViews) for (const state of this.#viewWrites) this.#renderWrites.add(state);
    this.#inlineSites.set(id, view.templates.length);
    return { id, parentId, index, source: emit(view.node), templates };
  }

  action(node: t.Expression, controlState?: string, projection?: Projection): EventBinding {
    const read = projection
      ? inspectExpressionPath(projection.expression, path => this.#readControl(path, projection.kind))
      : controlState ? { directState: controlState } : undefined;
    const allowed = resolveControlEvent(node, read, this.#setters, (callback, writes) => {
      this.#audit([t.expressionStatement(callback)], { writes });
    }, this.#effects);
    const writes = [...allowed];
    const state = controlState ?? writes[0];
    if (t.isIdentifier(node) && controlState && this.#setters.has(node.name)) return { state };

    const drafts = new Map<string, string>();
    const bridge: string[] = [];
    for (const [setter, key] of this.#setters) {
      if (!allowed.has(key)) continue;
      const draft = '$iuiValue' + drafts.size;
      drafts.set(key, draft);
      bridge.push(`let ${draft} = $iuiState[${JSON.stringify(key)}];`,
        `const ${setter} = change => { ${draft} = $iuiUpdate(${draft}, change); };`);
    }
    const invoke = `(${emit(node)})(${read ? '$iuiState.$event' : ''});`;
    const source = [this.#setterBridge(allowed), 'return (($iuiState) => {', ...this.#blocks, ...bridge,
      invoke, 'return ' + emitValues(drafts) + ';', '})(state);'].join('\n');
    return { state, action: { source, writes } };
  }
}
