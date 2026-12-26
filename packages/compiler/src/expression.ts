import type { ArrowFunctionExpression, CallExpression, Expression, FunctionDeclaration, Identifier, MemberExpression, Node, Statement } from '@babel/types';
import type { Scalar } from '@iui/protocol';
import { CompileError } from './diagnostic';

type Binding = { kind: 'value' | 'function'; code: string } | { kind: 'setter'; state: string } | { kind: 'pending' };
type Scope = { bindings: Map<string, Binding>; parent?: Scope };
type Action = { drafts: Map<string, string> };
type Context = { kind: 'top' | 'function' } | { kind: 'action'; action: Action };
type EventBinding = { state: string } & (
  | { value?: Scalar; action?: never }
  | { value?: never; action: { source: string; writes: string[] } }
);

const reservedNames = new Set(['__proto__', 'constructor', 'prototype', '$event', 'Math', 'useState', 'eval', 'arguments']);
const reservedFields = new Set(['__proto__', 'constructor', 'prototype', 'caller', 'callee', 'arguments']);
const binaryOperators = new Set(['+', '-', '*', '/', '%', '**', '===', '!==', '<', '<=', '>', '>=']);
const mathMethods = new Set([
  'abs', 'ceil', 'floor', 'round', 'trunc', 'min', 'max', 'sqrt', 'cbrt', 'pow', 'sign', 'hypot',
  'acos', 'asin', 'atan', 'atan2', 'cos', 'sin', 'tan', 'exp', 'log', 'log10', 'log2',
]);
const mathConstants = new Set(['PI', 'E', 'LN2', 'LN10', 'LOG2E', 'LOG10E', 'SQRT1_2', 'SQRT2']);
const propertyRead = 'const $read = (v, k) => { if (v !== null && (typeof v === "object" || typeof v === "string") && Object.hasOwn(v, k)) return v[k]; throw new TypeError("缺少自身字段"); };';
const arrayCall = 'const $array = (v, m, ...a) => { if (Array.isArray(v)) return Array.prototype[m].call(v, ...a); throw new TypeError("数组方法需要数组"); };';
const readScalar = 'const $scalar = (v, type) => { if (typeof v === type && (type !== "number" || Number.isFinite(v))) return v; throw new TypeError("状态值必须是同类型的有效标量"); };';

function fail(node: Node, message: string): never {
  throw new CompileError('compile', node.loc?.start.line ?? 1, message);
}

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

function keyName(node: Node, computed: boolean): string {
  let key: string;
  if (!computed && node.type === 'Identifier') key = node.name;
  else if (node.type === 'StringLiteral') key = node.value;
  else if (node.type === 'NumericLiteral' && Number.isFinite(node.value)) key = String(node.value);
  else return fail(node, '只允许静态字段名或字面量索引');
  if (reservedFields.has(key)) fail(node, '禁止读取或声明保留字段');
  return key;
}

function argument(node: CallExpression, index: number): Expression {
  const result = node.arguments[index];
  if (!result || result.type === 'SpreadElement' || result.type === 'ArgumentPlaceholder') {
    return fail(node, '函数参数必须是普通表达式');
  }
  return result;
}

function stateCode(name: string): string { return `state[${JSON.stringify(name)}]`; }

function returnObject(outputs: ReadonlyMap<string, string>): string {
  return `return {${Array.from(outputs, ([key, code]) => `[${JSON.stringify(key)}]: ${code}`).join(', ')}};`;
}

export class ScriptScope {
  readonly states = new Map<string, Scalar>();
  readonly #scope = childScope();
  readonly #declarations: string[] = [];
  #nextId = 0;
  #visited = 0;
  #usesPropertyRead = false;
  #usesArrayCall = false;

  add(body: Statement[]): void {
    const code = this.#block(body, this.#scope, { kind: 'top' }, 0);
    if (code) this.#declarations.push(code);
  }

  expression(node: Expression): string {
    return this.#expression(node, this.#scope, 0);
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
      declare(scope, param, { kind: 'value', code: 'state.$event' });
    }

    const action: Action = { drafts: new Map() };
    const code = node.body.type === 'BlockStatement'
      ? this.#block(node.body.body, scope, { kind: 'action', action }, 1)
      : this.#setterCall(node.body, scope, action, 1);
    const writes = [...action.drafts.keys()];
    if (writes.length === 0) fail(node, '事件回调必须调用至少一个已声明的 setter');
    const state = controlState ?? writes[0];
    if (!action.drafts.has(state)) fail(node, '事件回调必须写入控件绑定的状态');
    const initial = Array.from(action.drafts, ([name, local]) => `let ${local} = ${stateCode(name)};`);
    const source = [...this.#prelude(), readScalar, ...initial, code, returnObject(action.drafts)].join('\n');
    return { state, action: { source, writes } };
  }

  #prelude(): string[] {
    return [
      ...(this.#usesPropertyRead ? [propertyRead] : []),
      ...(this.#usesArrayCall ? [arrayCall] : []),
      ...this.#declarations,
    ];
  }

  #allocate() { return `$i${this.#nextId++}`; }

  #check(node: Node, depth: number) {
    if (depth > 64) fail(node, '计算语法最多允许 64 层嵌套');
    if (++this.#visited > 8192) fail(node, '计算语法最多允许 8192 个节点');
  }

  #statement(node: Statement, scope: Scope, context: Context, depth: number): string {
    this.#check(node, depth);
    const next = depth + 1;
    switch (node.type) {
      case 'EmptyStatement': return '';
      case 'VariableDeclaration':
        if (node.kind !== 'const') fail(node, '模型代码只允许 const 声明');
        return node.declarations.map(({ id, init }) => {
          if (!init) fail(id, 'const 需要初值');
          if (id.type === 'ArrayPattern' && context.kind === 'top') {
            const [state, setter] = id.elements;
            if (id.elements.length !== 2 || state?.type !== 'Identifier' || setter?.type !== 'Identifier' ||
                init.type !== 'CallExpression' || init.callee.type !== 'Identifier' || init.callee.name !== 'useState' ||
                init.arguments.length !== 1) {
              fail(id, '状态声明需要 const [状态, setter] = useState(标量)');
            }
            const value = scalarLiteral(argument(init, 0));
            if (value === undefined) fail(init, '状态初值需要字符串、布尔值或有限数值字面量');
            scope.bindings.set(state.name, { kind: 'value', code: stateCode(state.name) });
            scope.bindings.set(setter.name, { kind: 'setter', state: state.name });
            this.states.set(state.name, value);
            return '';
          }
          if (id.type !== 'Identifier') fail(id, '只支持简单 const 声明和顶层状态解构');
          const kind = init.type === 'ArrowFunctionExpression' ? 'function' : 'value';
          const value = init.type === 'ArrowFunctionExpression'
            ? this.#function(init, scope, next)
            : this.#expression(init, scope, next);
          const code = this.#allocate();
          scope.bindings.set(id.name, { kind, code });
          return `const ${code} = ${value};`;
        }).filter(Boolean).join('\n');
      case 'FunctionDeclaration': {
        if (context.kind === 'action' || !node.id) fail(node, '函数需要在计算作用域声明并命名');
        const body = this.#function(node, scope, next);
        const code = this.#allocate();
        scope.bindings.set(node.id.name, { kind: 'function', code });
        return `const ${code} = ${body};`;
      }
    }
    if (context.kind !== 'top') {
      switch (node.type) {
        case 'ReturnStatement':
          if (context.kind !== 'function' || !node.argument) fail(node, '只有纯函数可以返回计算结果');
          return `return ${this.#expression(node.argument, scope, next)};`;
        case 'BlockStatement':
          return `{${this.#block(node.body, childScope(scope), context, next)}}`;
        case 'IfStatement': {
          const test = this.#expression(node.test, scope, next);
          const consequent = this.#block([node.consequent], childScope(scope), context, next);
          const alternate = node.alternate ? this.#block([node.alternate], childScope(scope), context, next) : '';
          return `if (${test}) {${consequent}} else {${alternate}}`;
        }
        case 'ExpressionStatement':
          if (context.kind === 'action') return this.#setterCall(node.expression, scope, context.action, next);
      }
    }
    return fail(node, '该位置不支持此 JavaScript 语句');
  }

  #block(body: Statement[], scope: Scope, context: Context, depth: number): string {
    // Reserve local names so a reference before its declaration cannot resolve to an outer binding.
    for (const statement of body) {
      if (statement.type === 'FunctionDeclaration' && statement.id) {
        declare(scope, statement.id, { kind: 'pending' });
      }
      if (statement.type === 'VariableDeclaration') {
        for (const { id } of statement.declarations) {
          if (id.type === 'Identifier') declare(scope, id, { kind: 'pending' });
          else if (id.type === 'ArrayPattern' && context.kind === 'top') {
            for (const element of id.elements) {
              if (element?.type === 'Identifier') declare(scope, element, { kind: 'pending' });
            }
          }
        }
      }
    }
    return body.map(statement => this.#statement(statement, scope, context, depth)).filter(Boolean).join('\n');
  }

  #function(node: ArrowFunctionExpression | FunctionDeclaration, scope: Scope, depth: number): string {
    this.#check(node, depth);
    if (node.async || node.generator) fail(node, '只允许同步纯函数');
    const local = childScope(scope);
    const parameters = node.params.map(param => {
      if (param.type !== 'Identifier') fail(param, '函数参数必须为简单标识符');
      const code = this.#allocate();
      declare(local, param, { kind: 'value', code });
      return code;
    });
    const body = node.body.type === 'BlockStatement'
      ? this.#block(node.body.body, local, { kind: 'function' }, depth + 1)
      : `return ${this.#expression(node.body, local, depth + 1)};`;
    return `((${parameters.join(', ')}) => {${body}})`;
  }

  #setterCall(node: Expression, scope: Scope, action: Action, depth: number): string {
    this.#check(node, depth);
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.arguments.length !== 1) {
      fail(node, '事件语句需要单参数 setter 调用');
    }
    const binding = lookup(scope, node.callee.name);
    if (binding?.kind !== 'setter') fail(node, '事件只能写入已声明的状态');
    const draft = action.drafts.get(binding.state) ?? this.#allocate();
    action.drafts.set(binding.state, draft);
    const input = argument(node, 0);
    const type = JSON.stringify(typeof this.states.get(binding.state));
    if (input.type === 'ArrowFunctionExpression') {
      if (input.params.length > 1) fail(input, '函数式更新最多接收一个当前值参数');
      return `${draft} = $scalar(${this.#function(input, scope, depth + 1)}(${draft}), ${type});`;
    }
    return `${draft} = $scalar(${this.#expression(input, scope, depth + 1)}, ${type});`;
  }

  #callback(node: Expression, scope: Scope, depth: number): string {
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

  #call(node: CallExpression, scope: Scope, depth: number): string {
    const { callee } = node;
    const args = () => node.arguments.map((_, i) => this.#expression(argument(node, i), scope, depth)).join(', ');
    if (callee.type === 'Identifier') {
      const binding = lookup(scope, callee.name);
      if (binding?.kind === 'function') return `${binding.code}(${args()})`;
    }
    if (callee.type === 'MemberExpression') {
      const key = keyName(callee.property, callee.computed);
      if (this.#isMath(callee, scope)) {
        if (mathMethods.has(key)) return `Math.${key}(${args()})`;
      } else if (key === 'map' || key === 'filter' || key === 'reduce') {
        if (node.arguments.length !== (key === 'reduce' ? 2 : 1)) fail(node, 'map 和 filter 需要纯回调，reduce 还需要初值');
        const value = this.#expression(callee.object, scope, depth);
        const callback = this.#callback(argument(node, 0), scope, depth);
        const seed = key === 'reduce' ? `, ${this.#expression(argument(node, 1), scope, depth)}` : '';
        this.#usesArrayCall = true;
        return `$array(${value}, ${JSON.stringify(key)}, ${callback}${seed})`;
      }
    }
    return fail(node, '调用仅支持已声明的纯函数、允许的 Math 方法和数组方法');
  }

  #expression(node: Node, scope: Scope, depth: number): string {
    this.#check(node, depth);
    const next = (child: Node) => this.#expression(child, scope, depth + 1);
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
        return binding.code;
      }
      case 'ArrayExpression':
        return `[${node.elements.map(element => {
          if (!element) fail(node, '数组不能含空项');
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
        if (node.operator === '+' || node.operator === '-' || node.operator === '!') {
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
        this.#usesPropertyRead = true;
        return `$read(${next(node.object)}, ${JSON.stringify(key)})`;
      }
      case 'CallExpression': return this.#call(node, scope, depth + 1);
    }
    return fail(node, '不支持此 JavaScript 表达式');
  }
}
