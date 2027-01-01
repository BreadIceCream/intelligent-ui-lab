import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { ModelProtocol, RepairTargetInput } from '@iui/protocol';
import type { ReferenceSite } from './reference-sites';

type EditableField = { key: string; pairedWith?: string };
type FieldEdit = { kind: 'properties'; fields: EditableField[] };
export type ReferenceEdit = FieldEdit | { kind: 'reference'; shorthandKey?: string };

const maxFields = 16;
const identifier = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;

export function isReferenceLiteral(text: string): boolean {
  if (!text || text.length > 1000 || text.includes('\u0000')) return false;
  try {
    const value = parseExpression(text, { sourceType: 'module', attachComment: false, createParenthesizedExpressions: true });
    if (value.start !== 0 || value.end !== text.length) return false;
    const number = t.isUnaryExpression(value) && (value.operator === '-' || value.operator === '+') &&
      value.argument.start != null && !text.slice(1, value.argument.start).trim() ? value.argument : value;
    return t.isStringLiteral(value) || t.isBooleanLiteral(value) || t.isNullLiteral(value) ||
      (t.isNumericLiteral(number) && Number.isFinite(number.value));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return false;
    throw error;
  }
}

function propertyEdit(sites: readonly ReferenceSite[], raw: string, protocol: ModelProtocol) {
  const first = sites[0];
  const { fields, index } = first.field!;
  const editable: EditableField[] = [];
  const required: string[] = [];
  let cursor = index;
  // 只跨越本组未绑定的简写，以及紧邻它的、已绑定的简写值。永不吞入无关字段。
  for (const site of sites) {
    if (site.field?.fields !== fields || site.field.index !== cursor || !fields[cursor].shorthand) return;
    const key = fields[cursor++].key;
    if (site.adjacentState) {
      editable.push({ key, pairedWith: site.adjacentState });
      required.push(site.adjacentState);
      cursor++;
    } else {
      editable.push({ key });
    }
  }
  if (new Set(required).size !== required.length || editable.length > maxFields ||
      editable.length > first.available.length) return;
  const available = [...new Set([...required, ...first.available])].slice(0, 32);
  const start = first.start;
  const end = fields[cursor - 1].end;
  const fragment = raw.slice(start, end);
  const source = protocol === 'json' ? JSON.parse(`"${fragment}"`) as string : fragment;
  if (source.length > 1000 || /\/\/|\/\*/u.test(source)) return;
  const before = fields[index - 1]?.key;
  const after = fields[cursor]?.key;
  const input: RepairTargetInput = {
    id: `properties-${start}-${end}`, kind: 'properties', source, available, required,
    problem: '对象属性简写读取了未声明名称。只修正片段内的键值关系，保持字段顺序和已有依赖，不能确定则放弃。',
    ...((before || after) && { context: { ...(before && { before }), ...(after && { after }) } }),
  };
  return { kind: 'properties' as const, fields: editable, start, end, line: first.line, column: first.column, input };
}

function propertyEdits(sites: readonly ReferenceSite[], raw: string, protocol: ModelProtocol) {
  if (new Set(sites.map(site => site.name)).size !== sites.length) return;
  // 分段传输，跳过完好的中间属性。所有分段仍属于同一个原子修改。
  const segments: ReferenceSite[][] = [];
  let cursor = -1;
  let object;
  for (const site of sites) {
    if (!site.field) return;
    const { fields, index } = site.field;
    if (!fields[index].shorthand) return;
    if (object !== fields || cursor !== index) segments.push([]);
    segments.at(-1)!.push(site);
    object = fields;
    cursor = index + (site.adjacentState ? 2 : 1);
  }
  const targets = [];
  for (const segment of segments) {
    const target = propertyEdit(segment, raw, protocol);
    if (!target) return;
    targets.push({ ...target, group: sites[0].start });
  }
  return targets;
}

export function referenceEdits(sites: readonly ReferenceSite[], raw: string, protocol: ModelProtocol) {
  if (!sites.length || sites.length > maxFields || sites.some(site => site.role === 'restricted' ||
      (site.role === 'field' && site.available.length === 0) || site.name.length > 64 || !identifier.test(site.name))) return;
  const [first] = sites;
  if (sites.some(site => site.adjacentState) || sites.length > 1) {
    const properties = propertyEdits(sites, raw, protocol);
    if (properties || sites.some(site => site.adjacentState)) return properties;
  }
  return sites.map(({ start, end, line, column, available, name, role, field }) => {
    const key = field?.fields[field.index];
    const sourceKey = key?.quoted ? JSON.stringify(key.key) : key?.key;
    const allowLiteral = role === 'read';
    const input: RepairTargetInput = {
      id: `reference-${start}-${end}`, kind: 'reference',
      source: key && !key.shorthand ? `${sourceKey}: ${name}` : name,
      available, required: [],
      ...(allowLiteral && { allowLiteral }),
      problem: allowLiteral ? '引用了未声明的名称。选择一个可读的绑定名或单个标量字面量，无法确定则放弃。'
        : '字段引用了未声明的名称。选择一个可读的绑定名，无法确定则放弃。',
    };
    return { kind: 'reference' as const, start, end, line, column, input,
      ...(sites.length > 1 && { group: first.start }), ...(key?.shorthand && { shorthandKey: key.key }) };
  });
}

// 模型返回局部源码。仅从验证通过的 AST 重建键值，禁止把注释、额外语句或调用带回原文。
export function validateProperties(target: FieldEdit & { input: RepairTargetInput }, fragment: string, used: Set<string>) {
  if (!fragment || fragment.length > 1000 || /\/\/|\/\*|,\s*$/u.test(fragment)) return;
  let object: t.Expression;
  try {
    object = parseExpression(`{${fragment}}`, { sourceType: 'module', attachComment: false });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return;
    throw error;
  }
  if (!t.isObjectExpression(object)) return;
  const output: string[] = [];
  let cursor = 0;
  for (const { key, pairedWith } of target.fields) {
    const property = object.properties[cursor++];
    if (!t.isObjectProperty(property) || property.computed || property.shorthand ||
        !t.isIdentifier(property.key, { name: key }) || !t.isIdentifier(property.value)) return;
    const name = property.value.name;
    if (!target.input.available.includes(name) || used.has(name)) return;
    used.add(name);
    output.push(`${key}: ${name}`);
    if (pairedWith && name !== pairedWith) {
      // 相邻状态也可能是独立的有效字段。只有明确用作前一键的值才能合并。
      const preserved = object.properties[cursor++];
      if (!t.isObjectProperty(preserved) || !preserved.shorthand ||
          !t.isIdentifier(preserved.value, { name: pairedWith }) || used.has(pairedWith)) return;
      used.add(pairedWith);
      output.push(pairedWith);
    }
  }
  if (cursor === object.properties.length) return output.join(', ');
}
