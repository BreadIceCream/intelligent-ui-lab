import { parse, parseExpression } from '@babel/parser';
import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceFault, SourceItem } from '@iui/parser';
import { componentMetadata, isReservedStateName, type ModelProtocol, type RepairRecord, type UINode } from '@iui/protocol';
import type { DependencyIssue } from './dependencies';
import { CompileError } from './diagnostic';
import { compileItems } from './program';

export type RepairTargetInput = {
  id: string;
  kind: 'expression' | 'label' | 'reference';
  source: string;
  available: string[];
  required: string[];
  problem: string;
};

type Range = Pick<RepairRecord, 'start' | 'end' | 'line' | 'column'>;
type Target = Range & { input: RepairTargetInput };
export type RepairTarget = Target & (
  | { kind: 'expression'; template: t.Expression; hole: t.Expression }
  | { kind: 'label'; component: string }
  | { kind: 'reference'; shorthandKey?: string }
);

// Babel 7 的 CommonJS 入口在原生 ESM 与 Vite 中展开方式不同。
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;
type Script = Extract<SourceItem, { kind: 'script' }>;
const maxExpressionLength = 1000;
const maxLabelLength = 80;
const maxRequiredNames = 16;
const maxReferenceNames = 32;
const numericOperators = new Set(['+', '-', '*', '/', '%', '**']);
const identifier = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
const declarationStart = /^\s*const\s+[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*\s*=\s*/u;

function rangeAt(source: string, start: number, end: number): Range {
  let line = 1;
  let lineStart = 0;
  for (const match of source.slice(0, start).matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    line++;
    lineStart = match.index + match[0].length;
  }
  return { start, end, line, column: start - lineStart + 1 };
}

function rawOffset(source: string, start: number, decoded: number, protocol: ModelProtocol): number {
  if (protocol !== 'json') return start + decoded;
  let offset = start;
  for (let index = 0; index < decoded; index++) {
    offset += source[offset] !== '\\' ? 1 : source[offset + 1] === 'u' ? 6 : 2;
  }
  return offset;
}

function cleanExpression(text: string): t.Expression | undefined {
  if (!text || text.length > maxExpressionLength || /\/\/|\/\*|\u0000/u.test(text)) return;
  try {
    return parseExpression(text, { sourceType: 'module', attachComment: false });
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
}

function inspectNumbers(node: t.Expression, inspect: (node: t.Expression) => void, depth = 0): boolean {
  if (depth >= 64) return false;
  inspect(node);
  if (t.isNumericLiteral(node)) return Number.isFinite(node.value);
  if (t.isIdentifier(node)) return node.name.length <= 64 && identifier.test(node.name);
  if (t.isUnaryExpression(node) && (node.operator === '+' || node.operator === '-')) {
    return inspectNumbers(node.argument, inspect, depth + 1);
  }
  if (t.isBinaryExpression(node) && numericOperators.has(node.operator) && t.isExpression(node.left)) {
    return inspectNumbers(node.left, inspect, depth + 1) && inspectNumbers(node.right, inspect, depth + 1);
  }
  return false;
}

function earlierNames(items: SourceItem[], before: number): Set<string> {
  const names = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'script') continue;
    for (const statement of item.body) {
      if (!t.isVariableDeclaration(statement, { kind: 'const' })) continue;
      for (const declarator of statement.declarations) {
        const { id, init, end } = declarator;
        if (!init || end == null || end > before) continue;
        if (t.isArrowFunctionExpression(init)) continue;
        if (t.isArrayPattern(id) && t.isCallExpression(init) && t.isIdentifier(init.callee, { name: 'useState' })) {
          if (t.isIdentifier(id.elements[0])) names.add(id.elements[0].name);
        } else {
          for (const name of Object.keys(t.getBindingIdentifiers(id))) names.add(name);
        }
      }
    }
  }
  return names;
}

function expressionTarget(
  source: string, range: Range, template: t.Expression, findHole: (node: t.Expression) => boolean,
  available: ReadonlySet<string>, problem: string,
): RepairTarget | undefined {
  const holes: t.Expression[] = [];
  const required = new Set<string>();
  if (!inspectNumbers(template, node => {
    if (findHole(node)) holes.push(node);
    else if (t.isIdentifier(node)) required.add(node.name);
  })) return;
  if (holes.length !== 1 || required.size < 1 || required.size > maxRequiredNames ||
      [...required].some(name => !available.has(name))) return;
  const names = [...required];
  const input = { id: `expression-${range.start}-${range.end}`, kind: 'expression' as const,
    source, available: names, required: [...names], problem };
  return { ...range, input, kind: 'expression', template, hole: holes[0] };
}

function syntaxTarget(fault: SourceFault, items: SourceItem[], source: string, protocol: ModelProtocol) {
  if (fault.kind !== 'js') return;
  const opening = declarationStart.exec(fault.content);
  if (!opening) return;
  const offset = opening[0].length;
  const expression = fault.content.slice(offset).trimEnd().replace(/;$/u, '').trimEnd();
  const template = cleanExpression(`${expression} 0`);
  if (!template || template.end !== expression.length + 2) return;
  const start = rawOffset(source, fault.start, offset, protocol);
  const end = rawOffset(source, fault.start, offset + expression.length, protocol);
  if (end <= start) return;
  return expressionTarget(expression, rangeAt(source, start, end), template,
    node => t.isNumericLiteral(node) && node.start === expression.length + 1,
    earlierNames(items, start), '已闭合的 const 计算缺少末尾操作数。只补一个有限数值字面量，保留原运算与依赖。');
}

function missingInitializer(issue: DependencyIssue): t.Expression | undefined {
  if (issue.kind !== 'missing' || issue.provides.length !== 1 || issue.missing.length !== 1) return;
  try {
    const { body } = parse(issue.source, { sourceType: 'module', attachComment: false }).program;
    if (body.length !== 1 || !t.isVariableDeclaration(body[0], { kind: 'const' }) || body[0].declarations.length !== 1) return;
    const { id, init } = body[0].declarations[0];
    if (t.isIdentifier(id) && init) return init;
  } catch (error) {
    // 本地修复可能先修正了 AST，而记录中的原文仍无法单独解析。
    if (!(error instanceof SyntaxError) && !(error instanceof RangeError)) throw error;
  }
}

function missingTarget(issue: DependencyIssue, init: t.Expression, items: SourceItem[], source: string, protocol: ModelProtocol) {
  if (issue.source.length > maxExpressionLength || /\/\/|\/\*/u.test(issue.source) || init.start == null || init.end == null) return;
  const start = rawOffset(source, issue.start, init.start, protocol);
  const end = rawOffset(source, issue.start, init.end, protocol);
  return expressionTarget(issue.source.slice(init.start, init.end), rangeAt(source, start, end), init,
    node => t.isIdentifier(node, { name: issue.missing[0] }),
    earlierNames(items, start), 'const 计算有一个缺失项。以有限数值字面量替换该项，保留原运算与其他依赖。');
}

function earlierStateNames(items: SourceItem[], before: number): string[] {
  const names = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'script' || item.fault) continue;
    for (const statement of item.body) {
      if (!t.isVariableDeclaration(statement, { kind: 'const' })) continue;
      for (const { id, init, end } of statement.declarations) {
        if (end == null || end > before || !t.isArrayPattern(id) || id.elements.length !== 2 ||
            !t.isCallExpression(init) || !t.isIdentifier(init.callee, { name: 'useState' }) || init.arguments.length !== 1) continue;
        const [state, setter] = id.elements;
        if (!t.isIdentifier(state) || !t.isIdentifier(setter) || state.name.length > 64 ||
            !identifier.test(state.name) || isReservedStateName(state.name)) continue;
        names.add(state.name);
        if (names.size === maxReferenceNames) return [...names];
      }
    }
  }
  return [...names];
}

function referenceKey(property: t.ObjectProperty): string | undefined {
  if (property.computed) return;
  const { key } = property;
  const name = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) ? key.value
    : t.isNumericLiteral(key) && Number.isFinite(key.value) ? String(key.value) : undefined;
  if (name && name.length <= 64 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) && !isReservedStateName(name) && name !== 'toJSON') return name;
}

function hasUniqueKeys(object: t.ObjectExpression): boolean {
  const keys = new Set<string>();
  for (const property of object.properties) {
    const key = t.isObjectProperty(property) ? referenceKey(property) : undefined;
    if (key === undefined || keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

function referenceProperty(root: t.ObjectExpression, missing: string): t.ObjectProperty | undefined {
  let candidate: NodePath<t.ObjectProperty> | undefined;
  let references = 0;
  visit(t.file(t.program([t.expressionStatement(root)])), {
    ReferencedIdentifier(path) {
      if (!path.isIdentifier({ name: missing })) return;
      references++;
      const parent = path.parentPath;
      if (path.key === 'value' && parent.isObjectProperty() && !path.scope.getBinding(missing)) candidate = parent;
    },
  });
  if (references !== 1 || !candidate) return;
  // 只穿过对象字段值。展开、重复键、函数或其他表达式都可能改变选中的字段。
  for (let object: NodePath | null = candidate.parentPath; object;) {
    if (!object.isObjectExpression() || !hasUniqueKeys(object.node)) return;
    if (object.node === root) return candidate.node;
    const parent: NodePath | null = object.parentPath;
    if (object.key !== 'value' || !parent?.isObjectProperty()) return;
    object = parent.parentPath;
  }
}

function referenceTarget(issue: DependencyIssue, init: t.ObjectExpression, items: SourceItem[], source: string,
  protocol: ModelProtocol): RepairTarget | undefined {
  const [missing] = issue.missing;
  if (missing.length > 64 || !identifier.test(missing)) return;
  const field = referenceProperty(init, missing);
  if (!field || !t.isIdentifier(field.value) || field.value.start == null || field.value.end == null) return;
  const name = referenceKey(field);
  if (name === undefined) return;
  const start = rawOffset(source, issue.start, field.value.start, protocol);
  const end = rawOffset(source, issue.start, field.value.end, protocol);
  const range = rangeAt(source, start, end);
  if (range.line !== issue.line || range.column !== issue.column) return;
  const available = earlierStateNames(items, issue.start);
  if (available.length === 0) return;

  const key = t.isStringLiteral(field.key) ? JSON.stringify(name) : name;
  return {
    ...range, kind: 'reference', ...(field.shorthand && { shorthandKey: key }),
    input: { id: `reference-${start}-${end}`, kind: 'reference', source: field.shorthand ? key : `${key}: ${missing}`,
      available, required: [], problem: '对象字段值引用了未声明的名称。只返回一个可读的前置状态名，或放弃。' },
  };
}

function labelTarget(node: t.JSXElement, items: SourceItem[], source: string): RepairTarget | undefined {
  const { openingElement } = node;
  const { name, attributes } = openingElement;
  if ((!openingElement.selfClosing && !node.closingElement) || !t.isJSXIdentifier(name) ||
      name.start == null || name.end == null || !Object.hasOwn(componentMetadata, name.name)) return;
  const { fields, control } = componentMetadata[name.name as UINode['type']];
  if (!fields.label?.required || fields.label.kind !== 'string' ||
      fields.label.description !== '非空字符串' ||
      attributes.some(attribute => !t.isJSXAttribute(attribute) || t.isJSXIdentifier(attribute.name, { name: 'label' }))) return;
  const sample = t.jsxAttribute(t.jsxIdentifier('label'), t.stringLiteral('示例'));
  const candidate = { ...node, openingElement: { ...openingElement, attributes: [...attributes, sample] } };
  const range = rangeAt(source, name.start, name.end);
  try {
    const scripts = items.filter((item): item is Script => item.kind === 'script' && item.body.length > 0);
    compileItems([...scripts, { kind: 'jsx', line: range.line, node: candidate }], 'repair-check');
  } catch (error) {
    if (error instanceof CompileError) return;
    throw error;
  }

  const available: string[] = [];
  if (control?.event === 'onChange') {
    for (const attribute of attributes) {
      if (t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name, { name: control.prop }) &&
          t.isJSXExpressionContainer(attribute.value) && t.isIdentifier(attribute.value.expression)) {
        const state = attribute.value.expression.name;
        if (state.length <= 64 && identifier.test(state)) available.push(state);
      }
    }
  }
  return { ...range, kind: 'label', component: name.name,
    input: { id: `label-${range.start}-${range.end}`, kind: 'label', source: `<${name.name}>`,
      available, required: [], problem: '缺少必要的静态 label。返回简短的单行标签文字。' } };
}

export function findRepairTargets(
  items: SourceItem[], issues: readonly DependencyIssue[], jsxFaults: Iterable<t.JSXElement>, source: string,
  protocol: ModelProtocol, final: boolean,
): RepairTarget[] {
  const targets: RepairTarget[] = [];
  for (const item of items) {
    if (item.kind !== 'script' || !item.fault) continue;
    const target = syntaxTarget(item.fault, items, source, protocol);
    if (target) targets.push(target);
  }
  for (const issue of issues) {
    const init = missingInitializer(issue);
    if (!init) continue;
    const target = t.isObjectExpression(init) ? referenceTarget(issue, init, items, source, protocol)
      : final ? missingTarget(issue, init, items, source, protocol) : undefined;
    if (target) targets.push(target);
  }
  for (const node of jsxFaults) {
    const target = labelTarget(node, items, source);
    if (target) targets.push(target);
  }
  return targets.sort((left, right) => left.start - right.start);
}

function numericOperand(node: t.Expression): number | undefined {
  if (t.isNumericLiteral(node) && Number.isFinite(node.value)) return node.value;
  if (t.isUnaryExpression(node) && (node.operator === '+' || node.operator === '-') &&
      t.isNumericLiteral(node.argument) && Number.isFinite(node.argument.value)) {
    return node.operator === '-' ? -node.argument.value : node.argument.value;
  }
}

function matchesExpression(template: t.Expression, candidate: t.Expression, hole: t.Expression): boolean {
  if (template === hole) return numericOperand(candidate) !== undefined;
  if (t.isBinaryExpression(template) && t.isExpression(template.left) &&
      t.isBinaryExpression(candidate) && t.isExpression(candidate.left)) {
    const left = template.left === hole ? numericOperand(candidate.left) : undefined;
    const right = template.right === hole ? numericOperand(candidate.right) : undefined;
    if (template.operator !== '+' && template.operator !== '-' && (left === 0 || right === 0)) return false;
    if (template.operator === '**' && left === 1) return false;
    return template.operator === candidate.operator && matchesExpression(template.left, candidate.left, hole) &&
      matchesExpression(template.right, candidate.right, hole);
  }
  if (t.isUnaryExpression(template) && t.isUnaryExpression(candidate)) {
    return template.operator === candidate.operator && matchesExpression(template.argument, candidate.argument, hole);
  }
  return t.isNodesEquivalent(template, candidate);
}

export function makeModelRecord(target: RepairTarget, replacement: string, protocol: ModelProtocol): RepairRecord | undefined {
  const value = replacement.trim();
  const { start, end, line, column } = target;
  let text: string;
  if (target.kind === 'expression') {
    if (replacement.length > maxExpressionLength) return;
    const expression = cleanExpression(value);
    if (!expression || !matchesExpression(target.template, expression, target.hole)) return;
    text = value;
  } else if (target.kind === 'reference') {
    if (!identifier.test(replacement) || !target.input.available.includes(replacement)) return;
    text = target.shorthandKey === undefined ? replacement : `${target.shorthandKey}: ${replacement}`;
  } else {
    if (!value || replacement.length > maxLabelLength || /[\p{Cc}\u2028\u2029<>]/u.test(replacement)) return;
    text = `${target.component} label={${JSON.stringify(value)}}`;
  }
  return { method: 'model', code: target.kind === 'reference' ? 'model.reference' : 'model.replace', start, end, line, column,
    replacement: protocol === 'json' ? JSON.stringify(text).slice(1, -1) : text };
}
