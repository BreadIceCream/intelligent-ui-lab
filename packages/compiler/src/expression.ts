import { generate } from '@babel/generator';
import * as t from '@babel/types';
import type { Scalar } from '@iui/protocol';
import { CompileLimitError } from './diagnostic';
import { fail } from './expression-rules';
import { auditNative } from './native-policy';

type ScriptOptions = { auditMissing?: ReadonlySet<t.Identifier>; reservedChecks?: number };
type EventBinding = { state: string; action?: { source: string; writes: string[] } };
type Hook = { name: string; setter: string; initial: Scalar };

function emit(node: t.Node): string {
  return generate(node, { comments: false, concise: true, jsescOption: { minimal: true } }).code;
}

// 状态初值要进入跨版本协议。普通 JS 初始化、解构与执行顺序完全交给客体。
function readHook(id: t.Node, init: t.CallExpression): Hook {
  const [state, setter] = t.isArrayPattern(id) ? id.elements : [];
  if (!t.isArrayPattern(id) || id.elements.length !== 2 || !t.isIdentifier(state) || !t.isIdentifier(setter) ||
      init.arguments.length !== 1) fail(id, '状态声明需要 const [状态, setter] = useState(标量)');
  const value = init.arguments[0];
  let initial: Scalar;
  if (t.isStringLiteral(value) || t.isBooleanLiteral(value) || t.isNumericLiteral(value)) initial = value.value;
  else if (t.isUnaryExpression(value) && ['+', '-'].includes(value.operator) && t.isNumericLiteral(value.argument)) {
    initial = value.operator === '-' ? -value.argument.value : value.argument.value;
  } else return fail(init, '状态初值需要字符串、布尔值或有限数值字面量');
  if (typeof initial === 'number' && !Number.isFinite(initial)) fail(init, '状态初值需要字符串、布尔值或有限数值字面量');
  return { name: state.name, setter: setter.name, initial };
}

const setterBridge = `const $iuiUpdate = (current, change) => {
  const next = typeof change === "function" ? change(current) : change;
  if (typeof next !== typeof current || (typeof next === "number" && !Number.isFinite(next))) {
    throw new TypeError("状态值必须是同类型的有效标量");
  }
  return next;
};`;

function returnValues(outputs: ReadonlyMap<string, string>): string {
  return 'return {' + Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]:(${code})`).join(',') + '};';
}

/** 编译器仅识别 UI 状态、输出和事件边界。模型脚本在 QuickJS 里按原生 JS 运行。 */
export class ScriptScope {
  readonly states = new Map<string, Scalar>();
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
  } = {}) {
    auditNative(body, {
      names: this.#names, setters: this.#setters, ...options,
      auditMissing: this.options.auditMissing,
      check: (node, depth) => {
        if (depth > 64) fail(node, '计算语法最多允许 64 层嵌套', CompileLimitError);
        if (++this.#visited > 8192) fail(node, '计算语法最多允许 8192 个节点', CompileLimitError);
      },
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
    this.#audit(body, { hooks, declared: bindings, setters });
    for (const name of bindings) {
      if (this.#names.has(name) || this.#setters.has(name)) fail(body[0], '同一作用域不能重复声明变量');
    }
    for (const hook of states) {
      this.states.set(hook.name, hook.initial);
      this.#setters.set(hook.setter, hook.name);
    }
    for (const name of bindings) if (!this.#setters.has(name)) this.#names.add(name);
    this.#blocks.push(emit(t.program(program)));
  }

  expression(node: t.Expression): string {
    this.#audit([t.expressionStatement(node)]);
    return emit(node);
  }

  source(outputs: ReadonlyMap<string, string>): string {
    if (!this.#blocks.length) return returnValues(outputs);
    return ['return (($iuiState) => {', ...this.#blocks, returnValues(outputs), '})(state);'].join('\n');
  }

  action(node: t.Expression, controlState?: string): EventBinding {
    if (t.isIdentifier(node)) {
      const state = this.#setters.get(node.name);
      if (!state || state !== controlState) fail(node, '直接 setter 必须对应控件绑定的状态');
      return { state };
    }
    if ((!t.isArrowFunctionExpression(node) && !t.isFunctionExpression(node)) || node.async || node.generator) {
      fail(node, '事件需要直接 setter 或同步函数回调');
    }
    if (node.params.length > (controlState === undefined ? 0 : 1)) {
      fail(node, '控件回调最多接收一个标量参数，按钮回调不接收参数');
    }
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
    const source = [setterBridge, 'return (($iuiState) => {', ...this.#blocks, ...bridge,
      invoke, returnValues(drafts), '})(state);'].join('\n');
    return { state, action: { source, writes } };
  }
}
