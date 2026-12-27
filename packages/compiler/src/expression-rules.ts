import * as t from '@babel/types';
import { isReservedStateName, maxStateDepth, type ComponentField, type StateValue } from '@iui/protocol';
import { CompileError, CompileLimitError } from './diagnostic';

export function fail(node: t.Node, message: string, ErrorType = CompileError): never {
  const location = node.loc?.start;
  throw new ErrorType('compile', location?.line ?? 1, message, location && location.column + 1);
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

export function literalAttribute(node: t.Expression, kind: ComponentField['kind']): unknown {
  if (kind !== 'option[]' || !t.isArrayExpression(node)) return literal(node);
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
