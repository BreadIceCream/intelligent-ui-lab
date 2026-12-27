import type { CallExpression, Expression, Node } from '@babel/types';
import { CompileError } from './diagnostic';

const reservedFields = new Set(['__proto__', 'constructor', 'prototype', 'caller', 'callee', 'arguments']);
export const binaryOperators = new Set(['+', '-', '*', '/', '%', '**', '===', '!==', '<', '<=', '>', '>=']);
export const unaryOperators = new Set(['+', '-', '!']);
export const mathMethods = new Set([
  'abs', 'ceil', 'floor', 'round', 'trunc', 'min', 'max', 'sqrt', 'cbrt', 'pow', 'sign', 'hypot',
  'acos', 'asin', 'atan', 'atan2', 'cos', 'sin', 'tan', 'exp', 'log', 'log10', 'log2',
]);
export const mathConstants = new Set(['PI', 'E', 'LN2', 'LN10', 'LOG2E', 'LOG10E', 'SQRT1_2', 'SQRT2']);

export function fail(node: Node, message: string, ErrorType = CompileError): never {
  const location = node.loc?.start;
  throw new ErrorType('compile', location?.line ?? 1, message, location && location.column + 1);
}

export function keyName(node: Node, computed: boolean): string {
  let key: string;
  if (!computed && node.type === 'Identifier') key = node.name;
  else if (node.type === 'StringLiteral') key = node.value;
  else if (node.type === 'NumericLiteral' && Number.isFinite(node.value)) key = String(node.value);
  else return fail(node, '只允许静态字段名或字面量索引');
  if (reservedFields.has(key)) fail(node, '禁止读取或声明保留字段');
  return key;
}

export function argument(node: CallExpression, index: number): Expression {
  const result = node.arguments[index];
  if (!result || result.type === 'SpreadElement' || result.type === 'ArgumentPlaceholder') {
    return fail(node, '函数参数必须是普通表达式');
  }
  return result;
}
