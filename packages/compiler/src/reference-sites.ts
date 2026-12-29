import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { isReservedStateName } from '@iui/protocol';

type Field = {
  key: string;
  shorthand: boolean;
  quoted: boolean;
  start: number;
  end: number;
};

export interface ReferenceSite {
  name: string;
  start: number;
  end: number;
  line: number;
  column: number;
  available: string[];
  adjacentState?: string;
  deferred: boolean;
  role: 'field' | 'read' | 'restricted';
  field?: { fields: readonly Field[]; index: number };
}

// 只投影静态键和区间，不保存值、NodePath 或作用域对象。
export function staticKey(property: t.ObjectProperty): string | undefined {
  if (property.computed) return;
  const { key } = property;
  const name = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) ? key.value
    : t.isNumericLiteral(key) && Number.isFinite(key.value) ? String(key.value) : undefined;
  if (name && name.length <= 64 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) &&
      !isReservedStateName(name) && name !== 'toJSON') return name;
}

function describeFields(object: t.ObjectExpression): Field[] | null {
  const keys = new Set<string>();
  const fields: Field[] = [];
  for (const property of object.properties) {
    if (!t.isObjectProperty(property) || property.start == null || property.end == null) return null;
    const key = staticKey(property);
    if (!key || keys.has(key)) return null;
    keys.add(key);
    fields.push({ key, shorthand: property.shorthand, quoted: t.isStringLiteral(property.key), start: property.start, end: property.end });
  }
  return fields;
}

// 仅为根因构造，正常编译不建立第二份索引。positions 来自已审计的顶层状态声明。
export function referenceReader(positions: ReadonlyMap<string, number>) {
  const objects = new WeakMap<t.ObjectExpression, Field[] | null>();
  return (path: NodePath<t.Identifier>, owner: t.Statement): ReferenceSite => {
    const { name, start, end, loc } = path.node;
    if (start == null || end == null || !loc) throw new Error('缺少引用原文位置');
    function visible(state: string) {
      const declared = positions.get(state);
      if (declared == null || declared > start! || state.length > 64 || isReservedStateName(state)) return false;
      const binding = path.scope.getBinding(state);
      return !binding || binding.scope.path.isProgram();
    }
    const available: string[] = [];
    for (const state of positions.keys()) {
      if (visible(state)) available.push(state);
      if (available.length >= 32) break;
    }
    let deferred = false;
    let field: ReferenceSite['field'];
    let restricted = !t.isVariableDeclaration(owner, { kind: 'const' });
    for (let child: NodePath = path; child.parentPath && child.node !== owner; child = child.parentPath) {
      const parent = child.parentPath;
      if (parent.isFunction()) {
        deferred = true;
        if (child.key !== 'body' || (parent.parentPath.isVariableDeclarator() && parent.parentPath.parent === owner)) {
          restricted = true;
        }
      }
      if ((parent.isClassProperty() || parent.isClassPrivateProperty()) && !parent.node.static && child.key === 'value') {
        deferred = true;
      }
      if (parent.isObjectExpression()) {
        if (!objects.has(parent.node)) objects.set(parent.node, describeFields(parent.node));
        const fields = objects.get(parent.node);
        if (!fields) restricted = true;
        else if (path.parentPath === child && path.key === 'value' && typeof child.key === 'number') {
          field = { fields, index: child.key };
        }
      }
      // 确认为静态字段的值后，外层调用或展开消费的是容器。直接能力位置已由权限审计拒绝。
      // 仍须沿作用域检查写入、动态键、对象覆盖与延迟执行。
      const expandsValue = parent.isSpreadElement() && !(field && (child.isArrayExpression() || child.isNewExpression()));
      if ((!field && child.key === 'callee') || expandsValue ||
          parent.isAssignmentExpression() || parent.isUpdateExpression() || parent.isSequenceExpression() ||
          parent.isObjectPattern() || parent.isTaggedTemplateExpression() ||
          parent.isUnaryExpression({ operator: 'delete' }) || child.key === 'key' ||
          ((parent.isMemberExpression() || parent.isOptionalMemberExpression()) && child.key === 'property')) {
        restricted = true;
      }
    }
    // 右邻是否绑定由作用域决定，不能用投影给模型的名称上限决定。
    const next = field?.fields[field.index + 1];
    const adjacentState = next?.shorthand && visible(next.key) ? next.key : undefined;
    return { name, start, end, line: loc.start.line, column: loc.start.column + 1, adjacentState,
      available, deferred, role: restricted ? 'restricted' : field ? 'field' : 'read', field };
  };
}
