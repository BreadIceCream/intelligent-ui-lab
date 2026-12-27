import type { Scalar } from './types';
import { atField, atIndex, fail, readArray, readObject, type Site } from './validation-data';

export const maxTemplateDepth = 64;
export const maxTemplateNodes = 1024;
export const maxProgramBytes = 256 * 1024;
const maxDataDepth = 2 * maxTemplateDepth + 4;

type SnapshotData = Scalar | null | SnapshotData[] | { [key: string]: SnapshotData };
type Budget = { remaining: number; ancestors: Set<object> };

function charge(bytes: number, budget: Budget, site: Site): void {
  budget.remaining -= bytes;
  if (budget.remaining < 0) {
    fail(site, '程序快照超过 256 KiB 的 UTF-8 大小上限');
  }
}

function chargeString(value: string, budget: Budget, site: Site): void {
  if (value.length + 2 > budget.remaining) {
    fail(site, '程序快照超过 256 KiB 的 UTF-8 大小上限');
  }
  let bytes = 0;
  for (const character of JSON.stringify(value)) {
    const codePoint = character.codePointAt(0)!;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  charge(bytes, budget, site);
}

function isArray(value: object, site: Site): boolean {
  try {
    return Array.isArray(value);
  } catch {
    return fail(site, '无法读取数据属性');
  }
}

function copyData(value: unknown, budget: Budget, site: Site, depth: number): SnapshotData {
  if (depth > maxDataDepth) {
    fail(site, `程序数据嵌套过深，模板最多 ${maxTemplateDepth} 层`);
  }
  if (typeof value === 'string') {
    chargeString(value, budget, site);
    return value;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    fail(site, '必须是有限数值');
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    charge(JSON.stringify(value).length, budget, site);
    return value;
  }
  if (typeof value !== 'object') {
    fail(site, '必须是可序列化的 JSON 数据');
  }
  if (budget.ancestors.has(value)) {
    fail(site, '程序快照不能包含循环引用');
  }
  budget.ancestors.add(value);
  if (isArray(value, site)) {
    const items = readArray(value, site);
    charge(2 + Math.max(0, items.length - 1), budget, site);
    const snapshot = items.map((item, index) => copyData(item, budget, atIndex(site, index), depth + 1));
    budget.ancestors.delete(value);
    return snapshot;
  }
  const entries = Object.entries(readObject(value, site));
  charge(2 + Math.max(0, entries.length - 1), budget, site);
  const snapshot: { [key: string]: SnapshotData } = Object.create(null);
  for (const [key, item] of entries) {
    const property = atField(site, key);
    chargeString(key, budget, property);
    charge(1, budget, property);
    snapshot[key] = copyData(item, budget, property, depth + 1);
  }
  budget.ancestors.delete(value);
  return snapshot;
}

export function readProgramInput(input: unknown, site: Site): unknown {
  return copyData(input, { remaining: maxProgramBytes, ancestors: new Set() }, site, 1);
}
