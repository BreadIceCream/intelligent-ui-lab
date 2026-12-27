import { generate } from '@babel/generator';
import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { ArrowFunctionExpression, CallExpression, Expression, FunctionDeclaration, Identifier, MemberExpression, Node, Statement } from '@babel/types';
import type { Scalar } from '@iui/protocol';
import { dataCall } from './data-intrinsics';
import { CompileLimitError } from './diagnostic';
import { helperCall, lowerExpression, type Binding, type Helper } from './expression-babel';
import { argument, binaryOperators, fail, keyName, mathConstants, mathMethods, unaryOperators } from './expression-rules';

export type ExpressionCompiler = 'legacy' | 'babel';
type Scope = { bindings: Map<string, Binding>; parent?: Scope };
type Action = { drafts: Map<string, string> };
type Context = { kind: 'top' | 'function' } | { kind: 'action'; action: Action };
type EventBinding = { state: string } & (
  | { value?: Scalar; action?: never }
  | { value?: never; action: { source: string; writes: string[] } }
);
type ScriptOptions = {
  auditMissing?: ReadonlySet<Identifier>;
  auditUnsupported?: (node: CallExpression) => void;
  reservedChecks?: number;
};
type DataPattern = t.ArrayPattern | t.ObjectPattern;

const reservedNames = new Set(['__proto__', 'constructor', 'prototype', '$event', 'Math', 'useState', 'eval', 'arguments']);
const propertyRead = 'const $read = (v, k) => { if (v !== null && (typeof v === "object" || typeof v === "string") && Object.hasOwn(v, k)) return v[k]; throw new TypeError("缺少自身字段"); };';
const arrayCall = 'const $array = (v, m, ...a) => { if (Array.isArray(v)) return Array.prototype[m].call(v, ...a); throw new TypeError("数组方法需要数组"); };';
const stringifyScalar = 'const $string = v => { if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v); throw new TypeError("String 需要标量"); };';
const readScalar = 'const $scalar = (v, type) => { if (typeof v === type && (type !== "number" || Number.isFinite(v))) return v; throw new TypeError("状态值必须是同类型的有效标量"); };';

function childScope(parent?: Scope): Scope { return { bindings: new Map(), parent }; }

function lookup(scope: Scope, name: string): Binding | undefined {
  for (let current: Scope | undefined = scope; current; current = current.parent) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
  }
}

function declare(scope: Scope, id: Identifier, binding: Binding) {
  if (reservedNames.has(id.name)) fail(id, '不能使用保留的变量名');
  if (scope.bindings.has(id.name)) fail(id, '同一作用域不能重复声明变量');
  scope.bindings.set(id.name, binding);
}

function bindingNames(node: Node): Identifier[] {
  if (t.isIdentifier(node)) return [node];
  if (t.isArrayPattern(node)) return node.elements.filter((item): item is Identifier => t.isIdentifier(item));
  if (t.isObjectPattern(node)) {
    return node.properties.flatMap(prop => t.isObjectProperty(prop) && t.isIdentifier(prop.value) ? [prop.value] : []);
  }
  return [];
}

function constStatement(id: Identifier, value: Expression): t.VariableDeclaration {
  return t.variableDeclaration('const', [t.variableDeclarator(id, value)]);
}

function requirePattern(test: Expression, message: string): t.IfStatement {
  return t.ifStatement(test, t.throwStatement(t.newExpression(t.identifier('TypeError'), [t.stringLiteral(message)])));
}

function numberCode(n: number): string { return Object.is(n, -0) ? '-0' : String(n); }

function scalarLiteral(node: Node): Scalar | undefined {
  switch (node.type) {
    case 'BooleanLiteral':
    case 'StringLiteral':
      return node.value;
    case 'NumericLiteral':
      if (Number.isFinite(node.value)) return node.value;
      break;
    case 'UnaryExpression':
      if ((node.operator === '-' || node.operator === '+') &&
          node.argument.type === 'NumericLiteral' && Number.isFinite(node.argument.value)) {
        return node.operator === '-' ? -node.argument.value : node.argument.value;
      }
      break;
  }
}

function stateCode(name: string): string { return `state[${JSON.stringify(name)}]`; }

function stateExpression(name: string): t.MemberExpression {
  return t.memberExpression(t.identifier('state'), t.stringLiteral(name), true);
}

function emit(node: Node): string {
  return generate(node, { comments: false, concise: true, jsescOption: { minimal: true } }).code;
}

function returnObject(outputs: ReadonlyMap<string, string>): string {
  return `return {${Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]: ${code}`).join(', ')}};`;
}

export class ScriptScope {
  readonly states = new Map<string, Scalar>();
  readonly #scope = childScope();
  readonly #declarations: string[] = [];
  readonly #helpers = new Set<Helper>();
  #nextId = 0;
  #visited;

  constructor(private readonly expressionCompiler: ExpressionCompiler = 'babel', private readonly options: ScriptOptions = {}) {
    this.#visited = options.reservedChecks ?? 0;
  }

  get visitedNodes(): number { return this.#visited; }

  add(body: Statement[]): void {
    const statements = this.#block(body, this.#scope, { kind: 'top' }, 0);
    if (statements.length) this.#declarations.push(emit(t.program(statements)));
  }

  expression(node: Expression): string {
    return this.expressionCompiler === 'legacy'
      ? this.#legacyExpression(node, this.#scope, 0)
      : emit(this.#expression(node, this.#scope, 0));
  }

  source(outputs: ReadonlyMap<string, string>): string {
    return [...this.#prelude(), returnObject(outputs)].join('\n');
  }

  action(node: Expression, controlState?: string): EventBinding {
    if (node.type === 'Identifier') {
      const setter = lookup(this.#scope, node.name);
      if (setter?.kind !== 'setter' || setter.state !== controlState) {
        fail(node, '直接 setter 必须对应控件绑定的状态');
      }
      return { state: setter.state };
    }
    if (node.type !== 'ArrowFunctionExpression' || node.async || node.generator) {
      fail(node, '事件需要直接 setter 或同步箭头回调');
    }
    if (node.params.length > (controlState === undefined ? 0 : 1)) {
      fail(node, '控件回调最多接收一个标量参数，按钮回调不接收参数');
    }

    const scope = childScope(this.#scope);
    const [param] = node.params;
    if (param) {
      if (param.type !== 'Identifier') fail(param, '事件参数必须为简单标识符');
      declare(scope, param, { kind: 'value', code: stateExpression('$event') });
    }

    const action: Action = { drafts: new Map() };
    const statements = node.body.type === 'BlockStatement'
      ? this.#block(node.body.body, scope, { kind: 'action', action }, 1)
      : [this.#setterCall(node.body, scope, action, 1)];
    const writes = [...action.drafts.keys()];
    if (writes.length === 0) fail(node, '事件回调必须调用至少一个已声明的 setter');
    const state = controlState ?? writes[0];
    if (!action.drafts.has(state)) fail(node, '事件回调必须写入控件绑定的状态');
    const initial = Array.from(action.drafts, ([name, local]) => `let ${local} = ${stateCode(name)};`);
    const source = [
      ...this.#prelude(), readScalar, ...initial, emit(t.program(statements)), returnObject(action.drafts),
    ].join('\n');
    return { state, action: { source, writes } };
  }

  #prelude(): string[] {
    return [
      ...(this.#helpers.has('$read') ? [propertyRead] : []),
      ...(this.#helpers.has('$array') ? [arrayCall] : []),
      ...(this.#helpers.has('$data') ? [dataCall] : []),
      ...(this.#helpers.has('$string') ? [stringifyScalar] : []),
      ...this.#declarations,
    ];
  }

  #allocate() { return `$i${this.#nextId++}`; }

  #read(object: Expression, key: string): CallExpression {
    this.#helpers.add('$read');
    return helperCall('$read', [object, t.stringLiteral(key)]);
  }

  #check(node: Node, depth: number) {
    if (depth > 64) fail(node, '计算语法最多允许 64 层嵌套', CompileLimitError);
    if (++this.#visited > 8192) fail(node, '计算语法最多允许 8192 个节点', CompileLimitError);
  }

  #state(id: Node, init: CallExpression, scope: Scope, depth: number): void {
    const [state, setter] = t.isArrayPattern(id) ? id.elements : [];
    if (!t.isArrayPattern(id) || id.elements.length !== 2 || !t.isIdentifier(state) || !t.isIdentifier(setter) ||
        init.arguments.length !== 1) fail(id, '状态声明需要 const [状态, setter] = useState(标量)');
    const initial = argument(init, 0);
    for (const node of [id, init]) this.#check(node, depth);
    for (const node of [state, setter, initial]) this.#check(node, depth + 1);
    if (t.isUnaryExpression(initial)) this.#check(initial.argument, depth + 2);
    const value = scalarLiteral(initial);
    if (value === undefined) fail(init, '状态初值需要字符串、布尔值或有限数值字面量');
    scope.bindings.set(state.name, { kind: 'value', code: stateExpression(state.name) });
    scope.bindings.set(setter.name, { kind: 'setter', state: state.name });
    this.states.set(state.name, value);
  }

  #dataBinding(pattern: DataPattern, input: Identifier, scope: Scope, depth: number, parameter = false): Statement[] {
    this.#check(pattern, depth);
    const statements: Statement[] = [];
    const readBinding = (value: Node, key: string, level: number) => {
      this.#check(value, level);
      if (!t.isIdentifier(value)) fail(value, parameter ? '参数解构只允许绑定简单标识符' : 'const 解构只允许绑定简单标识符');
      const code = t.identifier(this.#allocate());
      const binding = { kind: 'value' as const, code };
      if (parameter) declare(scope, value, binding);
      else scope.bindings.set(value.name, binding);
      statements.push(constStatement(code, this.#read(input, key)));
    };

    if (t.isArrayPattern(pattern)) {
      const isArray = t.callExpression(t.memberExpression(t.identifier('Array'), t.identifier('isArray')), [input]);
      statements.push(requirePattern(t.unaryExpression('!', isArray), '数组解构需要数组'));
      for (const [index, item] of pattern.elements.entries()) {
        if (item) readBinding(item, String(index), depth + 1);
        else this.#check(pattern, depth + 1);
      }
    } else {
      if (!pattern.properties.length) {
        statements.push(requirePattern(t.binaryExpression('==', input, t.nullLiteral()), '对象解构需要非空值'));
      }
      for (const prop of pattern.properties) {
        this.#check(prop, depth + 1);
        if (!t.isObjectProperty(prop) || prop.computed) {
          fail(prop, parameter ? '对象参数解构只允许静态字段' : '对象 const 解构只允许静态字段');
        }
        readBinding(prop.value, keyName(prop.key, false), depth + 2);
      }
    }
    return statements;
  }

  #statement(node: Statement, scope: Scope, context: Context, depth: number): Statement[] {
    this.#check(node, depth);
    const next = depth + 1;
    switch (node.type) {
      case 'EmptyStatement': return [];
      case 'VariableDeclaration':
        if (node.kind !== 'const') fail(node, '模型代码只允许 const 声明');
        return node.declarations.flatMap(({ id, init }) => {
          if (!init) fail(id, 'const 需要初值');
          if (t.isCallExpression(init) && t.isIdentifier(init.callee, { name: 'useState' })) {
            if (context.kind !== 'top') fail(init, '状态声明只允许在计算块顶层');
            this.#state(id, init, scope, next);
            return [];
          }
          if (t.isArrayPattern(id) || t.isObjectPattern(id)) {
            // RHS 在同块的绑定仍处于暂时性死区时降低，并在 QuickJS 中求值一次。
            const value = this.#expression(init, scope, next);
            const code = t.identifier(this.#allocate());
            return [constStatement(code, value), ...this.#dataBinding(id, code, scope, next)];
          }
          if (id.type !== 'Identifier') fail(id, 'const 只支持简单标识符或浅层解构');
          const kind = init.type === 'ArrowFunctionExpression' ? 'function' : 'value';
          const value = init.type === 'ArrowFunctionExpression'
            ? this.#function(init, scope, next)
            : this.#expression(init, scope, next);
          const code = t.identifier(this.#allocate());
          scope.bindings.set(id.name, { kind, code });
          return [constStatement(code, value)];
        });
      case 'FunctionDeclaration': {
        if (context.kind === 'action' || !node.id) fail(node, '函数需要在计算作用域声明并命名');
        const body = this.#function(node, scope, next);
        const code = t.identifier(this.#allocate());
        scope.bindings.set(node.id.name, { kind: 'function', code });
        return [constStatement(code, body)];
      }
    }
    if (context.kind !== 'top') {
      switch (node.type) {
        case 'ReturnStatement':
          if (context.kind !== 'function' || !node.argument) fail(node, '只有纯函数可以返回计算结果');
          return [t.returnStatement(this.#expression(node.argument, scope, next))];
        case 'BlockStatement':
          return [t.blockStatement(this.#block(node.body, childScope(scope), context, next))];
        case 'IfStatement': {
          const test = this.#expression(node.test, scope, next);
          const consequent = this.#block([node.consequent], childScope(scope), context, next);
          const alternate = node.alternate ? this.#block([node.alternate], childScope(scope), context, next) : [];
          return [t.ifStatement(test, t.blockStatement(consequent), t.blockStatement(alternate))];
        }
        case 'ExpressionStatement':
          if (context.kind === 'action') return [this.#setterCall(node.expression, scope, context.action, next)];
      }
    }
    return fail(node, '该位置不支持此 JavaScript 语句');
  }

  #block(body: Statement[], scope: Scope, context: Context, depth: number): Statement[] {
    // Reserve local names so a reference before its declaration cannot resolve to an outer binding.
    for (const statement of body) {
      if (statement.type === 'FunctionDeclaration' && statement.id) {
        declare(scope, statement.id, { kind: 'pending' });
      }
      if (statement.type === 'VariableDeclaration') {
        for (const { id } of statement.declarations) {
          for (const name of bindingNames(id)) declare(scope, name, { kind: 'pending' });
        }
      }
    }
    return body.flatMap(statement => this.#statement(statement, scope, context, depth));
  }

  #function(
    node: ArrowFunctionExpression | FunctionDeclaration, scope: Scope, depth: number, allowPatterns = true,
  ): ArrowFunctionExpression {
    this.#check(node, depth);
    if (node.async || node.generator) fail(node, '只允许同步纯函数');
    const local = childScope(scope);
    const initializers: Statement[] = [];
    const bind = (id: Identifier) => {
      const code = t.identifier(this.#allocate());
      declare(local, id, { kind: 'value', code });
      return code;
    };
    const parameters = node.params.map(param => {
      if (param.type === 'Identifier') return bind(param);
      if (!allowPatterns) fail(param, '函数参数必须为简单标识符');
      if (!t.isArrayPattern(param) && !t.isObjectPattern(param)) fail(param, '函数参数只支持简单标识符或浅层解构');
      const code = t.identifier(this.#allocate());
      initializers.push(...this.#dataBinding(param, code, local, depth + 1, true));
      return code;
    });
    const body = node.body.type === 'BlockStatement'
      ? this.#block(node.body.body, local, { kind: 'function' }, depth + 1)
      : [t.returnStatement(this.#expression(node.body, local, depth + 1))];
    return t.arrowFunctionExpression(parameters, t.blockStatement([...initializers, ...body]));
  }

  #setterCall(node: Expression, scope: Scope, action: Action, depth: number): t.ExpressionStatement {
    this.#check(node, depth);
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.arguments.length !== 1) {
      fail(node, '事件语句需要单参数 setter 调用');
    }
    const binding = lookup(scope, node.callee.name);
    if (binding?.kind !== 'setter') fail(node, '事件只能写入已声明的状态');
    const name = action.drafts.get(binding.state) ?? this.#allocate();
    action.drafts.set(binding.state, name);
    const draft = t.identifier(name);
    const input = argument(node, 0);
    const type = t.stringLiteral(typeof this.states.get(binding.state));
    let value: Expression;
    if (input.type === 'ArrowFunctionExpression') {
      if (input.params.length > 1) fail(input, '函数式更新最多接收一个当前值参数');
      value = t.callExpression(this.#function(input, scope, depth + 1, false), [draft]);
    } else {
      value = this.#expression(input, scope, depth + 1);
    }
    const checked = t.callExpression(t.identifier('$scalar'), [value, type]);
    return t.expressionStatement(t.assignmentExpression('=', draft, checked));
  }

  #callback(node: Expression, scope: Scope, depth: number): Expression {
    if (node.type === 'ArrowFunctionExpression') return this.#function(node, scope, depth);
    if (node.type === 'Identifier') {
      const binding = lookup(scope, node.name);
      if (binding?.kind === 'function') return binding.code;
    }
    return fail(node, '数组回调需要同步箭头函数或已声明的纯函数');
  }

  #isMath(node: MemberExpression, scope: Scope): boolean {
    return node.object.type === 'Identifier' && node.object.name === 'Math' && !lookup(scope, 'Math');
  }

  #legacyCall(node: CallExpression, scope: Scope, depth: number): string {
    const { callee } = node;
    const args = () => node.arguments.map((_, i) => this.#legacyExpression(argument(node, i), scope, depth)).join(', ');
    if (callee.type === 'Identifier') {
      const binding = lookup(scope, callee.name);
      if (binding?.kind === 'function') return `${emit(binding.code)}(${args()})`;
      if (!binding && callee.name === 'String') {
        if (node.arguments.length !== 1) fail(node, 'String 需要一个标量参数');
        this.#helpers.add('$string');
        return `$string(${args()})`;
      }
    }
    if (callee.type === 'MemberExpression') {
      const key = keyName(callee.property, callee.computed);
      if (this.#isMath(callee, scope)) {
        if (mathMethods.has(key)) return `Math.${key}(${args()})`;
      } else if (key === 'map' || key === 'filter' || key === 'reduce') {
        if (node.arguments.length !== (key === 'reduce' ? 2 : 1)) fail(node, 'map 和 filter 需要纯回调，reduce 还需要初值');
        const value = this.#legacyExpression(callee.object, scope, depth);
        const callback = emit(this.#callback(argument(node, 0), scope, depth));
        const seed = key === 'reduce' ? `, ${this.#legacyExpression(argument(node, 1), scope, depth)}` : '';
        this.#helpers.add('$array');
        return `$array(${value}, ${JSON.stringify(key)}, ${callback}${seed})`;
      }
    }
    return fail(node, '调用仅支持已授权的纯函数和数据运算');
  }

  #expression(node: Node, scope: Scope, depth: number): Expression {
    // Only the comparison path parses the legacy emitter's checked output.
    if (this.expressionCompiler === 'legacy') return parseExpression(this.#legacyExpression(node, scope, depth));
    const { auditMissing, auditUnsupported } = this.options;
    return lowerExpression(node, depth, {
      check: (child, level) => this.#check(child, level),
      resolve: name => lookup(scope, name),
      // 审计仍检查同一声明的其余表达式，产物不会进入可执行快照。
      auditMissing: auditMissing && (child => auditMissing.has(child)),
      auditUnsupported,
      callback: (child, level) => this.#callback(child, scope, level),
      use: helper => this.#helpers.add(helper),
    });
  }

  #legacyExpression(node: Node, scope: Scope, depth: number): string {
    this.#check(node, depth);
    const next = (child: Node) => this.#legacyExpression(child, scope, depth + 1);
    switch (node.type) {
      case 'StringLiteral':
      case 'BooleanLiteral': return JSON.stringify(node.value);
      case 'NumericLiteral':
        if (!Number.isFinite(node.value)) fail(node, '数值字面量必须有限');
        return numberCode(node.value);
      case 'NullLiteral': return 'null';
      case 'Identifier': {
        const binding = lookup(scope, node.name);
        if (binding?.kind !== 'value') fail(node, '该引用必须是已声明的值');
        return emit(binding.code);
      }
      case 'ArrayExpression':
        return `[${node.elements.map(element => {
          if (!element) fail(node, '数组不能含空项');
          if (element.type === 'SpreadElement') fail(element, '数组不能使用展开操作');
          return next(element);
        }).join(', ')}]`;
      case 'ObjectExpression': {
        const keys = new Set<string>();
        const fields = node.properties.map(prop => {
          if (prop.type !== 'ObjectProperty' || prop.computed) fail(prop, '对象仅支持静态数据字段');
          const key = keyName(prop.key, false);
          if (keys.has(key)) fail(prop, '对象字段不可重复');
          keys.add(key);
          return `[${JSON.stringify(key)}]: ${next(prop.value)}`;
        });
        return `({${fields.join(', ')}})`;
      }
      case 'TemplateLiteral': {
        const items: string[] = [];
        for (const [index, quasi] of node.quasis.entries()) {
          const text = quasi.value.cooked;
          if (text == null) fail(quasi, '模板字符串含非法转义');
          items.push(JSON.stringify(text));
          if (index < node.expressions.length) items.push(`String(${next(node.expressions[index])})`);
        }
        return `(${items.join(' + ')})`;
      }
      case 'UnaryExpression':
        if (unaryOperators.has(node.operator)) {
          return `(${node.operator} ${next(node.argument)})`;
        }
        break;
      case 'BinaryExpression':
        if (binaryOperators.has(node.operator)) return `(${next(node.left)} ${node.operator} ${next(node.right)})`;
        break;
      case 'LogicalExpression': return `(${next(node.left)} ${node.operator} ${next(node.right)})`;
      case 'ConditionalExpression':
        return `(${next(node.test)} ? ${next(node.consequent)} : ${next(node.alternate)})`;
      case 'MemberExpression': {
        const key = keyName(node.property, node.computed);
        if (this.#isMath(node, scope)) {
          if (!mathConstants.has(key)) fail(node, '此 Math 常量不在允许范围');
          return `Math.${key}`;
        }
        const object = next(node.object);
        this.#helpers.add('$read');
        return `$read(${object}, ${JSON.stringify(key)})`;
      }
      case 'CallExpression': return this.#legacyCall(node, scope, depth + 1);
    }
    return fail(node, '不支持此 JavaScript 表达式');
  }
}
