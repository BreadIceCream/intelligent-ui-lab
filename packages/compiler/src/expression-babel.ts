import traverse from '@babel/traverse';
import * as t from '@babel/types';
import {
  argument, binaryOperators, fail, keyName, mathConstants, mathMethods, unaryOperators,
} from './expression-rules';

// Babel 7 ships traverse as CommonJS. Native ESM and the Vite bundle expose its default differently.
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

export type Binding =
  | { kind: 'value' | 'function'; code: t.Expression }
  | { kind: 'setter'; state: string }
  | { kind: 'pending' };
export type Helper = '$read' | '$array' | '$string';
type Permissions = {
  check(node: t.Node, depth: number): void;
  resolve(name: string): Binding | undefined;
  auditMissing?(node: t.Identifier): boolean;
  callback(node: t.Expression, depth: number): t.Expression;
  use(helper: Helper): void;
};

export function helperCall(helper: Helper, args: t.Expression[]): t.CallExpression {
  return t.callExpression(t.identifier(helper), args);
}

function mathMember(node: t.MemberExpression, permissions: Permissions): boolean {
  return t.isIdentifier(node.object, { name: 'Math' }) && !permissions.resolve('Math');
}

function mathProperty(key: string): t.MemberExpression {
  return t.memberExpression(t.identifier('Math'), t.identifier(key));
}

function lowerCall(node: t.CallExpression, depth: number, permissions: Permissions): t.Expression {
  const { callee } = node;
  const lower = (value: t.Expression) => lowerExpression(value, depth, permissions);
  const args = () => node.arguments.map((_, index) => lower(argument(node, index)));
  if (t.isIdentifier(callee)) {
    const binding = permissions.resolve(callee.name);
    if (binding?.kind === 'function') return t.callExpression(binding.code, args());
    if (!binding && callee.name === 'String') {
      if (node.arguments.length !== 1) fail(node, 'String 需要一个标量参数');
      permissions.use('$string');
      return helperCall('$string', args());
    }
  }
  if (t.isMemberExpression(callee)) {
    const key = keyName(callee.property, callee.computed);
    if (mathMember(callee, permissions)) {
      if (mathMethods.has(key)) return t.callExpression(mathProperty(key), args());
    } else if (key === 'map' || key === 'filter' || key === 'reduce') {
      if (node.arguments.length !== (key === 'reduce' ? 2 : 1)) fail(node, 'map 和 filter 需要纯回调，reduce 还需要初值');
      const value = lower(callee.object);
      const callback = permissions.callback(argument(node, 0), depth);
      const seed = key === 'reduce' ? [lower(argument(node, 1))] : [];
      permissions.use('$array');
      return helperCall('$array', [value, t.stringLiteral(key), callback, ...seed]);
    }
  }
  return fail(node, '调用仅支持已声明的纯函数、String、允许的 Math 方法和数组方法');
}

function lowerMember(node: t.MemberExpression, depth: number, permissions: Permissions): t.Expression {
  const key = keyName(node.property, node.computed);
  if (mathMember(node, permissions)) {
    if (!mathConstants.has(key)) fail(node, '此 Math 常量不在允许范围');
    return mathProperty(key);
  }
  const object = lowerExpression(node.object, depth, permissions);
  permissions.use('$read');
  return helperCall('$read', [object, t.stringLiteral(key)]);
}

export function lowerExpression(root: t.Node, depth: number, permissions: Permissions): t.Expression {
  if (!t.isExpression(root)) fail(root, '不支持此 JavaScript 表达式');
  const statement = t.expressionStatement(root);
  const program = t.program([statement]);
  const depths = new WeakMap<t.Node, number>([[root, depth]]);
  const objectKeys = new WeakMap<t.Node, Set<string>>();
  const transformed = new WeakMap<t.Node, t.Expression>();
  const finish = new WeakMap<t.Node, () => t.Expression>();
  const result = (node: t.Node) => transformed.get(node)!;

  // Only model data positions are visited as expressions. Generated guards and scoped
  // names are stored separately, leaving parser nodes available to the next snapshot.
  visit(t.file(program), {
    noScope: true,
    enter(path) {
      const { node } = path;
      if (node === program || node === statement) return;
      const level = depths.get(node);
      if (level === undefined) { path.skip(); return; }
      const next = (child: t.Node) => {
        depths.set(child, level + 1);
        return () => result(child);
      };
      const replace = (value: t.Expression) => {
        transformed.set(node, value);
        path.skip();
      };

      const keys = objectKeys.get(node);
      if (keys) {
        if (!t.isObjectProperty(node) || node.computed) fail(node, '对象仅支持静态数据字段');
        const key = keyName(node.key, false);
        if (keys.has(key)) fail(node, '对象字段不可重复');
        keys.add(key);
        depths.set(node.value, level);
        return;
      }
      if (t.isSpreadElement(node)) fail(node, '数组不能使用展开操作');
      permissions.check(node, level);
      switch (node.type) {
        case 'StringLiteral':
          return replace(t.stringLiteral(node.value));
        case 'NumericLiteral':
          if (!Number.isFinite(node.value)) fail(node, '数值字面量必须有限');
          return replace(t.numericLiteral(node.value));
        case 'BooleanLiteral':
        case 'NullLiteral':
          return replace(node);
        case 'Identifier': {
          const binding = permissions.resolve(node.name);
          if ((!binding || binding.kind === 'pending') && permissions.auditMissing?.(node)) {
            return replace(t.numericLiteral(0));
          }
          if (binding?.kind !== 'value') fail(node, '该引用必须是已声明的值');
          return replace(binding.code);
        }
        case 'ArrayExpression': {
          const items: (() => t.Expression)[] = [];
          for (const item of node.elements) {
            if (!item) {
              finish.set(node, () => fail(node, '数组不能含空项'));
              return;
            }
            items.push(next(item));
          }
          finish.set(node, () => ({ ...node, elements: items.map(item => item()) }));
          return;
        }
        case 'ObjectExpression': {
          const keys = new Set<string>();
          for (const prop of node.properties) {
            depths.set(prop, level + 1);
            objectKeys.set(prop, keys);
          }
          finish.set(node, () => ({
            ...node,
            properties: node.properties.map(prop => {
              // The property visitor checked this shape and its key before visiting the value.
              const field = prop as t.ObjectProperty;
              return { ...field, shorthand: false, value: result(field.value) };
            }),
          }));
          return;
        }
        case 'TemplateLiteral': {
          for (const quasi of node.quasis) {
            if (quasi.value.cooked == null) fail(quasi, '模板字符串含非法转义');
          }
          const values = node.expressions.map(next);
          finish.set(node, () => ({ ...node, expressions: values.map(value => value()) }));
          return;
        }
        case 'UnaryExpression': {
          if (!unaryOperators.has(node.operator)) break;
          const operand = next(node.argument);
          finish.set(node, () => ({ ...node, argument: operand() }));
          return;
        }
        case 'BinaryExpression':
        case 'LogicalExpression': {
          if (node.type === 'BinaryExpression' && !binaryOperators.has(node.operator)) break;
          const left = next(node.left);
          const right = next(node.right);
          finish.set(node, () => ({ ...node, left: left(), right: right() }));
          return;
        }
        case 'ConditionalExpression': {
          const test = next(node.test);
          const consequent = next(node.consequent);
          const alternate = next(node.alternate);
          finish.set(node, () => ({ ...node, test: test(), consequent: consequent(), alternate: alternate() }));
          return;
        }
        case 'CallExpression':
          return replace(lowerCall(node, level + 1, permissions));
        case 'MemberExpression':
          return replace(lowerMember(node, level + 1, permissions));
      }
      fail(node, '不支持此 JavaScript 表达式');
    },
    exit({ node }) {
      const build = finish.get(node);
      if (build) transformed.set(node, build());
    },
  });
  return result(root);
}
