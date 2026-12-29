import traverse from '@babel/traverse';
import * as t from '@babel/types';
import { isReservedStateName, maxStateDepth, type ComponentField, type StateValue } from '@iui/protocol';
import { CompileError, CompileLimitError } from './diagnostic';

// Babel 7 的 CommonJS 入口在原生 ESM 与 Vite 中展开方式不同。
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;
export const arithmeticOperators: ReadonlySet<string> = new Set(['+', '-', '*', '/', '%', '**']);

export function fail(node: t.Node, message: string, ErrorType = CompileError): never {
  const location = node.loc?.start;
  throw new ErrorType('compile', location?.line ?? 1, message, location && location.column + 1);
}

export function checkExpressionBudget(node: t.Node, depth: number, visited: number) {
  if (depth > 64) fail(node, '计算语法最多允许 64 层嵌套', CompileLimitError);
  if (visited > 8192) fail(node, '计算语法最多允许 8192 个节点', CompileLimitError);
}

// 静态 JSX 属性与动态模板目录使用相同的字面量规则。
export function literal(node: t.Expression, depth = 0): unknown {
  if (t.isStringLiteral(node) || t.isBooleanLiteral(node) || t.isNumericLiteral(node)) return node.value;
  if (t.isNullLiteral(node)) return null;
  if (t.isUnaryExpression(node, { operator: '-' }) && t.isNumericLiteral(node.argument)) return -node.argument.value;
  if (t.isArrayExpression(node)) {
    if (depth > 64) fail(node, '计算语法最多允许 64 层嵌套', CompileLimitError);
    const values = node.elements.map(item => {
      if (!item) fail(node, '数组不能含空项');
      return t.isSpreadElement(item) ? undefined : literal(item, depth + 1);
    });
    if (!values.includes(undefined)) return values;
  }
  return undefined;
}

function numericConstant(node: t.Expression, audit?: (node: t.Expression) => void): number | undefined {
  let checked = 0;
  function isArithmetic(part: t.Node, depth: number): boolean {
    checkExpressionBudget(part, depth, ++checked);
    if (t.isNumericLiteral(part)) {
      if (!Number.isFinite(part.value)) fail(part, '必须是有限数值');
      return true;
    }
    if (t.isUnaryExpression(part) && (part.operator === '+' || part.operator === '-')) {
      return isArithmetic(part.argument, depth + 1);
    }
    return t.isBinaryExpression(part) && arithmeticOperators.has(part.operator) &&
      isArithmetic(part.left, depth + 1) && isArithmetic(part.right, depth + 1);
  }
  // Babel 也能处理其他表达式。这里只交给它无引用、无访问和无调用的纯数值算式。
  if (!isArithmetic(node, 0)) return;
  audit?.(node);
  let value: number | undefined;
  visit(t.file(t.program([t.expressionStatement(node)])), {
    noScope: true,
    ExpressionStatement(path) {
      const result = path.get('expression').evaluate();
      if (result.confident && typeof result.value === 'number') {
        if (!Number.isFinite(result.value)) fail(node, '必须是有限数值');
        value = result.value;
      }
      path.stop();
    },
  });
  return value;
}

export function attributeValue(attribute: t.JSXAttribute): t.Expression | undefined {
  const value = attribute.value;
  if (t.isStringLiteral(value)) return value;
  if (t.isJSXExpressionContainer(value) && t.isExpression(value.expression)) return value.expression;
}

// 只有唯一的同名属性才能提供明确的原始绑定。
export function attributeExpression(node: t.JSXElement, name: string): t.Expression | undefined {
  let match: t.JSXAttribute | undefined;
  for (const attribute of node.openingElement.attributes) {
    if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name, { name })) continue;
    if (match) return;
    match = attribute;
  }
  return match && attributeValue(match);
}

export function literalAttribute(node: t.Expression, field: ComponentField, auditConstant?: (node: t.Expression) => void): unknown {
  if (field.kind !== 'option[]' || !t.isArrayExpression(node)) {
    const value = literal(node);
    if (value !== undefined || field.kind !== 'number' || field.target || field.values) return value;
    return numericConstant(node, auditConstant);
  }
  const options = node.elements.map(item => {
    if (!item) fail(node, '数组不能含空项');
    if (t.isSpreadElement(item)) return undefined;
    if (!t.isObjectExpression(item)) return literal(item);
    const option: Record<string, unknown> = Object.create(null);
    for (const property of item.properties) {
      if (!t.isObjectProperty(property) || property.computed || !t.isExpression(property.value)) return undefined;
      const key = t.isIdentifier(property.key) ? property.key.name : t.isStringLiteral(property.key) ? property.key.value : undefined;
      if (key === undefined || key === '__proto__') return undefined;
      const value = literal(property.value);
      if (value === undefined) return undefined;
      option[key] = value;
    }
    return option;
  });
  return options.includes(undefined) ? undefined : options;
}

export function stateLiteral(node: t.Node | null | undefined, owner: t.Node, depth = 0): StateValue {
  if (depth > maxStateDepth) fail(owner, `状态数据最多 ${maxStateDepth} 层`, CompileLimitError);
  if (t.isStringLiteral(node) || t.isBooleanLiteral(node)) return node.value;
  if (t.isNumericLiteral(node) && Number.isFinite(node.value)) return node.value;
  if (t.isUnaryExpression(node) && (node.operator === '+' || node.operator === '-') &&
      t.isNumericLiteral(node.argument) && Number.isFinite(node.argument.value)) {
    return node.operator === '-' ? -node.argument.value : node.argument.value;
  }
  if (t.isArrayExpression(node)) return node.elements.map(item => stateLiteral(item, node, depth + 1));
  if (t.isObjectExpression(node)) {
    const value: Record<string, StateValue> = Object.create(null);
    for (const property of node.properties) {
      if (!t.isObjectProperty(property) || property.computed) {
        fail(property, '状态记录只允许静态字段');
      }
      const { key } = property;
      const name = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) || t.isNumericLiteral(key) ? String(key.value) : undefined;
      if (name === undefined || isReservedStateName(name)) fail(key, '状态记录字段名无效');
      value[name] = stateLiteral(property.value, property, depth + 1);
    }
    return value;
  }
  return fail(node ?? owner, '状态初值只允许字符串、布尔值、有限数值、数组和记录字面量');
}

export function checkEventCallback(node: t.Expression, change: boolean): void {
  if ((!t.isArrowFunctionExpression(node) && !t.isFunctionExpression(node)) || node.async || node.generator) {
    fail(node, '事件需要直接 setter 或同步函数回调');
  }
  if (node.params.length > (change ? 1 : 0)) {
    fail(node, '控件回调最多接收一个值参数，按钮回调不接收参数');
  }
}
