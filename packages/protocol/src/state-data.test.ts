// @vitest-environment node

import { expect, test, vi } from 'vitest';
import { isStateValue, maxStateBytes, maxStateDepth, maxStateEntries, reservedStateNames, sameStateKind } from './index';

test('状态值接收有限标量、稠密数组、普通记录及共享子项', () => {
  const task = Object.assign(Object.create(null), { id: 'a', done: false });
  expect(isStateValue([task, task, { count: 0, text: '', flags: [] }])).toBe(true);
  expect(sameStateKind([], [0])).toBe(true);
  expect(sameStateKind({ count: 0 }, { text: '' })).toBe(true);
  expect(sameStateKind([], {})).toBe(false);
  expect(sameStateKind(0, false)).toBe(false);
});

test('状态值拒绝稀疏、循环、访问器、符号、保留字段和非数据值', () => {
  const getter = vi.fn(() => '未执行');
  const accessor = Object.defineProperty({}, 'value', { get: getter, enumerable: true });
  const cycle: unknown[] = [];
  cycle.push(cycle);
  for (const value of [
    null, undefined, Infinity, NaN, 1n, new Date(), () => 1, Array(1),
    Object.assign([], { extra: 1 }), { [Symbol('value')]: 1 }, accessor, cycle,
    ...reservedStateNames.map(name => [{ [name]: 1 }]),
  ]) {
    expect(isStateValue(value)).toBe(false);
  }
  expect(getter).not.toHaveBeenCalled();
});

test('状态值在精确的深度、条目数与 UTF-8 JSON 大小边界有效', () => {
  let state: unknown = 1;
  for (let index = 0; index < maxStateDepth; index++) state = [state];
  expect(isStateValue(state)).toBe(true);
  expect(isStateValue([state])).toBe(false);
  expect(isStateValue(Array(maxStateEntries).fill(0))).toBe(true);
  expect(isStateValue(Array(maxStateEntries + 1).fill(0))).toBe(false);

  const string = '界'.repeat(Math.floor((maxStateBytes - 2) / 3)) + 'a'.repeat((maxStateBytes - 2) % 3);
  expect(isStateValue(string)).toBe(true);
  expect(isStateValue(string + 'a')).toBe(false);
  expect(isStateValue('"'.repeat(maxStateBytes / 2))).toBe(false);
});
