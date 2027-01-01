import type { StateValue } from './types';
import { atField, atIndex, fail, jsonStringBytes, readArray, readNonEmptyString, readObject, type Site } from './validation-data';

export const maxStateDepth = 32;
export const maxStateEntries = 4096;
export const maxStateBytes = 64 * 1024;
export const reservedStateNames = Object.freeze(['__proto__', 'constructor', 'prototype', '$target', '$event', '$writes'] as const);
const reserved = new Set<string>(reservedStateNames);

export function isReservedStateName(name: string): boolean {
  return reserved.has(name);
}

export function sameStateKind(a: StateValue, b: StateValue): boolean {
  return typeof a === typeof b && Array.isArray(a) === Array.isArray(b);
}

type Budget = { bytes: number; entries: number; ancestors: Set<object> };

function chargeBytes(bytes: number, budget: Budget, site: Site): void {
  budget.bytes -= bytes;
  if (budget.bytes < 0) fail(site, '状态数据超过 64 KiB 的 UTF-8 大小上限');
}

function chargeString(value: string, budget: Budget, site: Site): void {
  if (value.length + 2 > budget.bytes) fail(site, '状态数据超过 64 KiB 的 UTF-8 大小上限');
  chargeBytes(jsonStringBytes(value), budget, site);
}

function chargeEntries(entries: number, budget: Budget, site: Site): void {
  budget.entries -= entries;
  if (budget.entries < 0) fail(site, `状态数据最多 ${maxStateEntries} 个条目`);
  chargeBytes(2 + Math.max(0, entries - 1), budget, site);
}

export function readStateValue(input: unknown, site: Site): StateValue {
  const budget: Budget = { bytes: maxStateBytes, entries: maxStateEntries, ancestors: new Set() };

  function read(value: unknown, field: Site, depth: number): StateValue {
    if (depth > maxStateDepth) fail(field, `状态数据最多嵌套 ${maxStateDepth} 层`);
    if (typeof value === 'string') {
      chargeString(value, budget, field);
      return value;
    }
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      chargeBytes(JSON.stringify(value).length, budget, field);
      return value;
    }
    if (typeof value !== 'object' || value === null) {
      fail(field, '状态数据只能包含字符串、布尔值、有限数值、数组或普通记录');
    }
    if (budget.ancestors.has(value)) fail(field, '状态数据不能包含循环引用');
    budget.ancestors.add(value);
    let result: StateValue;
    if (Array.isArray(value)) {
      const items = readArray(value, field);
      chargeEntries(items.length, budget, field);
      result = items.map((item, index) => read(item, atIndex(field, index), depth + 1));
    } else {
      const entries = Object.entries(readObject(value, field));
      chargeEntries(entries.length, budget, field);
      result = Object.fromEntries(entries.map(([name, item]) => {
        const itemSite = atField(field, name);
        if (isReservedStateName(name)) fail(itemSite, '不能使用保留的状态字段名');
        chargeString(name, budget, itemSite);
        chargeBytes(1, budget, itemSite);
        return [name, read(item, itemSite, depth + 1)];
      }));
    }
    budget.ancestors.delete(value);
    return result;
  }

  return read(input, site, 0);
}

export function isStateValue(input: unknown): input is StateValue {
  try {
    readStateValue(input, { path: '$' });
    return true;
  } catch {
    return false;
  }
}

export function lookupState(name: string, states: Record<string, StateValue>, site: Site): StateValue {
  if (!Object.hasOwn(states, name)) fail(site, '引用的状态未声明');
  return states[name];
}

// 旧动作逐键返回全部授权输出。显式事务只返回本次实际写入的键值。
export function readTransaction(input: Record<string, unknown>, site: Site) {
  if (!Object.hasOwn(input, 'transaction')) return {};
  if (input.transaction !== true) fail(atField(site, 'transaction'), '无效的事件事务标记');
  return { transaction: true as const };
}

export function readStateWrites(input: unknown, states: Record<string, StateValue>, site: Site): string[] {
  const writes = new Set<string>();
  for (const [index, item] of readArray(input, site).entries()) {
    const itemSite = atIndex(site, index);
    const name = readNonEmptyString(item, itemSite);
    lookupState(name, states, itemSite);
    if (writes.has(name)) fail(itemSite, '写入状态不能重复');
    writes.add(name);
  }
  if (writes.size === 0) fail(site, '必须声明至少一个写入状态');
  return [...writes];
}
