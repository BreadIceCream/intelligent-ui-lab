import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { SourceFault, SourceItem } from '@iui/parser';
import { componentMetadata, type RepairTargetInput, type ModelProtocol, type RepairRecord, type UINode } from '@iui/protocol';
import type { DependencyIssue } from './dependencies';
import { CompileError } from './diagnostic';
import { arithmeticOperators } from './expression-rules';
import { associateOption, optionReader } from './option-edits';
import { compileItems } from './program';
import { referenceEdits, validateProperties, type ReferenceEdit } from './reference-edits';
import type { UnitContract } from './unit-targets';
import { rangeAt } from './unit-syntax';

export type { RepairTargetInput } from '@iui/protocol';
export { maxUnitSetupLength, maxUnitSourceLength } from '@iui/protocol';
export { findUnitTargets, makeUnitRepair, reviewUnitRepair, type UnitFault } from './unit-targets';

type Range = Pick<RepairRecord, 'start' | 'end' | 'line' | 'column'>;
type Target = Range & { input: RepairTargetInput; group?: number; jsxOffset?: number };
export type RepairTarget = Target & (
  | { kind: 'expression'; template: t.Expression; hole: t.Expression }
  | { kind: 'label'; component: string }
  | { kind: 'option' }
  | { kind: 'unit'; setupAt?: number; reserved: { nodes: number; events: number }; contract: UnitContract }
  | ReferenceEdit
);

type Script = Extract<SourceItem, { kind: 'script' }>;
const maxExpressionLength = 1000;
const maxLabelLength = 80;
const maxRequiredNames = 16;
const identifier = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
const declarationStart = /^\s*const\s+[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*\s*=\s*/u;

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
  if (t.isBinaryExpression(node) && arithmeticOperators.has(node.operator) && t.isExpression(node.left)) {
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

function missingTarget(issue: DependencyIssue, items: SourceItem[], source: string, protocol: ModelProtocol) {
  const init = issue.initializer;
  if (!init || issue.provides.length !== 1 || issue.missing.length !== 1 || issue.source.length > maxExpressionLength ||
      /\/\/|\/\*/u.test(issue.source) || init.start == null || init.end == null) return;
  const { start, end } = init;
  const fragment = source.slice(start, end);
  const expression = protocol === 'json' ? JSON.parse(`"${fragment}"`) as string : fragment;
  return expressionTarget(expression, rangeAt(source, start, end), init,
    node => t.isIdentifier(node, { name: issue.missing[0] }),
    earlierNames(items, start), 'const 计算有一个缺失项。以有限数值字面量替换该项，保留原运算与其他依赖。');
}

function labelTarget(node: t.JSXElement, items: SourceItem[], source: string): RepairTarget | undefined {
  const { openingElement } = node;
  const { name, attributes } = openingElement;
  if ((!openingElement.selfClosing && !node.closingElement) || !t.isJSXIdentifier(name) ||
      name.start == null || name.end == null || !Object.hasOwn(componentMetadata, name.name)) return;
  const { jsxFields: fields, control } = componentMetadata[name.name as UINode['type']];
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

export type RepairSkip = { start: number; end: number; reason: 'waiting' | 'no-safe-edit' };

export function findRepairTargets(
  items: SourceItem[], issues: readonly DependencyIssue[], jsxFaults: Iterable<t.JSXElement>, source: string,
  protocol: ModelProtocol, final: boolean, skipped?: (location: RepairSkip) => void,
): RepairTarget[] {
  const targets: RepairTarget[] = [];
  for (const item of items) {
    if (item.kind !== 'script' || !item.fault) continue;
    const target = syntaxTarget(item.fault, items, source, protocol);
    if (target) targets.push(target);
  }
  for (const issue of issues) {
    if (issue.kind === 'blocked') continue;
    const sites = issue.sites ?? [];
    const location = sites[0] ?? issue;
    if (issue.kind === 'syntax') {
      if (!targets.some(t => t.start >= issue.start && t.end <= issue.end)) {
        skipped?.({ start: issue.start, end: issue.end, reason: 'no-safe-edit' });
      }
      continue;
    }
    // 延迟执行的词法引用和普通计算在收尾后才可判定，静态字段可在块闭合时处理。
    if (!final && sites.some(site => site.deferred || site.role === 'read')) {
      skipped?.({ start: location.start, end: location.end, reason: 'waiting' });
      continue;
    }
    const numeric = final && sites.length === 1 && sites[0].role === 'read'
      ? missingTarget(issue, items, source, protocol) : undefined;
    const group = numeric ? [numeric] : issue.provides.length === 1 ? referenceEdits(sites, source, protocol) : undefined;
    if (group) targets.push(...group);
    else skipped?.({ start: location.start, end: location.end, reason: 'no-safe-edit' });
  }
  const readOption = optionReader(items, issues, source, protocol);
  for (const node of jsxFaults) {
    const jsxOffset = node.start;
    if (jsxOffset == null) continue;
    const target = labelTarget(node, items, source) ?? readOption(node, final);
    if (target === 'waiting') skipped?.({ start: jsxOffset, end: jsxOffset + 1, reason: 'waiting' });
    else if (target) targets.push({ ...target, jsxOffset });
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

export function makeModelRecord(
  target: RepairTarget, replacement: string, protocol: ModelProtocol, used = new Set<string>(),
): RepairRecord | undefined {
  if (target.kind === 'unit') return;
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
  } else if (target.kind === 'option') {
    const updated = associateOption(target.input, replacement);
    if (!updated) return;
    text = updated;
  } else if (target.kind === 'properties') {
    const result = validateProperties(target, value, used);
    if (!result) return;
    text = result;
  } else {
    if (!value || replacement.length > maxLabelLength || /[\p{Cc}\u2028\u2029<>]/u.test(replacement)) return;
    text = `${target.component} label={${JSON.stringify(value)}}`;
  }
  const code = target.kind === 'label' || target.kind === 'expression' ? 'model.replace' : `model.${target.kind}`;
  return { method: 'model', code, start, end, line, column,
    replacement: protocol === 'json' ? JSON.stringify(text).slice(1, -1) : text };
}
