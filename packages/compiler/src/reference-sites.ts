import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { isReservedStateName } from '@iui/protocol';
import { allowedName } from './unit-syntax';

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

// 仅为根因投影名称，不发送声明源码或值。
export function referenceReader(positions: ReadonlyMap<string, number>, states: ReadonlySet<string>) {
  const objects = new WeakMap<t.ObjectExpression, Field[] | null>();
  return (path: NodePath<t.Identifier>, owner: t.Statement): ReferenceSite => {
    const { name, start, end, loc } = path.node;
    if (start == null || end == null || !loc) throw new Error('缺少引用原文位置');
    function visible(name: string) {
      if (!allowedName(name)) return false;
      const binding = path.scope.getBinding(name);
      const declared = !binding || binding.scope.path.isProgram() ? positions.get(name) : binding.path.node.end;
      return declared != null && declared <= start!;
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
    const visibleState = (name: string) => states.has(name) && visible(name) &&
      path.scope.getBinding(name)?.scope.path.isProgram() !== false;
    const adjacentState = next?.shorthand && visibleState(next.key) ? next.key : undefined;
    const available: string[] = [];
    const names = field ? states : new Set([...positions.keys(), ...Object.keys(path.scope.getAllBindings())]);
    for (const name of names) {
      if (field ? visibleState(name) : visible(name)) available.push(name);
      if (available.length >= 32) break;
    }
    return { name, start, end, line: loc.start.line, column: loc.start.column + 1, adjacentState,
      available, deferred, role: restricted ? 'restricted' : field ? 'field' : 'read', field };
  };
}
