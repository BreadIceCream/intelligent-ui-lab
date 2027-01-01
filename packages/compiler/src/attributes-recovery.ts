import {
  VISITOR_KEYS, booleanLiteral, isNode, jsxExpressionContainer, numericLiteral, stringLiteral,
  type JSXAttribute, type JSXElement, type Node,
} from '@babel/types';
import type { SourceItem } from '@iui/parser';
import {
  componentMetadata, ignoredRecoveryAttributes, normalizeVisualValue, type ComponentDefinition, type ModelProtocol,
  type ComponentField, type RepairRecord, type Scalar, type UINode,
} from '@iui/protocol';
import { CompileLimitError } from './diagnostic';

type Attribute = JSXElement['openingElement']['attributes'][number];
type Edit = { code: RepairRecord['code']; value?: Scalar };

const maxRepairs = 64;

function isVisualLiteralDomain(field: ComponentField): boolean {
  const { required, kind, values, recovery, rule } = field;
  if (required || rule !== undefined) return false;
  switch (recovery?.kind) {
    case 'boolean': return kind === 'boolean' && values === undefined;
    case 'choice': return kind === 'string' && !!values?.length && values.every(value => typeof value === 'string');
    // 数值与本地图标不参与跨组件恢复，即使它们是已登记的选项。
    default: return false;
  }
}

function sameDomain(first: ComponentField, next: ComponentField): boolean {
  if (first.kind !== next.kind) return false;
  const firstValues = first.values, nextValues = next.values;
  if (firstValues === nextValues) return true;
  return firstValues !== undefined && nextValues !== undefined && firstValues.length === nextValues.length &&
    firstValues.every(value => nextValues.includes(value)) && nextValues.every(value => firstValues.includes(value));
}

function misplacedVisualFields(): Map<string, ComponentField | null> {
  const fields = new Map<string, ComponentField | null>();
  for (const component of Object.values(componentMetadata)) {
    for (const [prop, field] of Object.entries(component.jsxFields)) {
      const first = fields.get(prop);
      // 任一组件的声明不兼容时，该属性名不再允许跨组件省略。
      if (first === null) continue;
      if (!isVisualLiteralDomain(field) || (first && !sameDomain(first, field))) fields.set(prop, null);
      else if (first === undefined) fields.set(prop, field);
    }
  }
  return fields;
}

const misplacedFields = misplacedVisualFields();

function matchesVisualLiteral(field: ComponentField, value: Scalar | null): boolean {
  if (typeof value !== field.kind) return false;
  return typeof value === 'boolean' || (typeof value === 'string' && field.values?.includes(value) === true);
}

function staticValue(attribute: JSXAttribute): Scalar | null | undefined {
  const { value } = attribute;
  if (!value) return true;
  const literal = value.type === 'JSXExpressionContainer' ? value.expression : value;
  switch (literal.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral': return literal.value;
    case 'NullLiteral': return null;
    case 'UnaryExpression':
      if (literal.operator === '-' && literal.argument.type === 'NumericLiteral') return -literal.argument.value;
  }
}

function attributeGroups(attributes: readonly Attribute[]): Map<string, JSXAttribute[]> {
  const groups = new Map<string, JSXAttribute[]>();
  for (const attribute of attributes) {
    if (attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier') continue;
    const key = attribute.name.name;
    const group = groups.get(key);
    if (group) group.push(attribute);
    else groups.set(key, [attribute]);
  }
  return groups;
}

function planEdits(component: ComponentDefinition, attributes: readonly Attribute[]): Map<JSXAttribute, Edit> {
  const edits = new Map<JSXAttribute, Edit>();
  for (const [key, group] of attributeGroups(attributes)) {
    const [first, ...duplicates] = group;
    const field = Object.hasOwn(component.jsxFields, key) ? component.jsxFields[key] : undefined;
    const ignored = !field && Object.hasOwn(ignoredRecoveryAttributes, key)
      ? ignoredRecoveryAttributes[key as keyof typeof ignoredRecoveryAttributes]
      : undefined;
    const misplaced = !field && component.container ? misplacedFields.get(key) : undefined;
    if (!ignored && !misplaced && (!field?.recovery || field.required)) continue;
    const value = staticValue(first);
    if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) continue;
    if (duplicates.some(attribute => !Object.is(value, staticValue(attribute)))) continue;

    // 任意模板、对象、函数等仍走严格编译。className 只接受普通的类名列表。
    if (ignored === 'classList' && (typeof value !== 'string' || /[^a-zA-Z0-9_$\s-]/u.test(value))) continue;
    if (!ignored && misplaced && !matchesVisualLiteral(misplaced, value)) continue;
    const edit = field ? normalizeVisualValue(field, value) : { code: 'visual.unrecognized' };
    // 保留资源类图标的全部原始属性，由严格入口诊断。
    if (!edit && field?.recovery?.kind === 'iconName' && (typeof value !== 'string' || !field.values?.includes(value))) continue;
    if (edit) edits.set(first, edit);
    for (const attribute of duplicates) edits.set(attribute, { code: 'visual.duplicate' });
  }
  return edits;
}

export function repairAttributes(items: SourceItem[], source: string, protocol: ModelProtocol): { items: SourceItem[]; repairs: RepairRecord[] } {
  const repairs: RepairRecord[] = [];

  function replace(attribute: JSXAttribute, edit: Edit): JSXAttribute | undefined {
    const site = edit.value === undefined ? attribute : attribute.value;
    const location = site?.loc?.start;
    if (site?.start == null || site.end == null || site.start < 0 || site.end > source.length || site.start >= site.end || !location) {
      return attribute;
    }
    const { line } = location;
    const column = location.column + 1;
    if (repairs.length >= maxRepairs) throw new CompileLimitError('compile', line, '属性修复超过恢复上限', column);
    const { value } = edit;
    const literal = value === undefined ? '' : typeof value === 'string' ? JSON.stringify(value) : `{${value}}`;
    // JSON 块的 AST 偏移已映射到原文，替换文本也要编码为 JSON 字符串内容。
    const replacement = protocol === 'json' ? JSON.stringify(literal).slice(1, -1) : literal;
    repairs.push({ method: 'local', code: edit.code, start: site.start, end: site.end, replacement, line, column });
    if (value === undefined) return;
    const nextValue = typeof value === 'string' ? stringLiteral(value)
      : jsxExpressionContainer(typeof value === 'boolean' ? booleanLiteral(value) : numericLiteral(value));
    return { ...attribute, value: nextValue };
  }

  // 只从容器子表达式进入计算树。Babel 负责描述语法的子节点，
  // 遇到 JSX 时交回同一套属性策略，不进入组件属性和事件代码。
  function visitExpression(node: Node, depth: number): Node {
    if (depth > 64) {
      throw new CompileLimitError('compile', node.loc?.start.line ?? 1, '计算语法最多允许 64 层嵌套', undefined,
        { code: 'compile.complexity-limit' });
    }
    if (node.type === 'JSXElement') return visit(node, depth);
    let changed: Record<string, unknown> | undefined;
    for (const key of VISITOR_KEYS[node.type]) {
      const field: unknown = node[key as keyof Node];
      if (isNode(field)) {
        const next = visitExpression(field, depth + 1);
        if (next !== field) (changed ??= {})[key] = next;
      } else if (Array.isArray(field)) {
        let copy: unknown[] | undefined;
        for (const [index, child] of field.entries()) {
          if (!isNode(child)) continue;
          const next = visitExpression(child, depth + 1);
          if (next !== child) (copy ??= field.slice())[index] = next;
        }
        if (copy) (changed ??= {})[key] = copy;
      }
    }
    return changed ? { ...node, ...changed } : node;
  }

  function visit(node: JSXElement, depth = -1): JSXElement {
    const { name, attributes } = node.openingElement;
    if (name.type !== 'JSXIdentifier' || !Object.hasOwn(componentMetadata, name.name)) return node;
    const component = componentMetadata[name.name as UINode['type']];
    const edits = planEdits(component, attributes);
    const openingElement = edits.size ? {
      ...node.openingElement,
      attributes: attributes.flatMap((attribute): Attribute[] => {
        const edit = attribute.type === 'JSXAttribute' && edits.get(attribute);
        const result = edit ? replace(attribute, edit) : attribute;
        return result ? [result] : [];
      }),
    } : node.openingElement;
    const children = component.container ? node.children.map((child): JSXElement['children'][number] => {
      if (child.type === 'JSXElement') return visit(child, depth < 0 ? -1 : depth + 1);
      if (child.type !== 'JSXExpressionContainer' || child.expression.type === 'JSXEmptyExpression') return child;
      const expression = visitExpression(child.expression, depth < 0 ? 0 : depth + 2);
      return expression === child.expression ? child : { ...child, expression: expression as typeof child.expression };
    }) : node.children;
    if (openingElement === node.openingElement && children.every((child, index) => child === node.children[index])) return node;
    return { ...node, openingElement, children };
  }

  const repaired = items.map(item => {
    if (item.kind !== 'jsx') return item;
    const node = visit(item.node);
    return node === item.node ? item : { ...item, node };
  });
  return { items: repaired, repairs };
}
