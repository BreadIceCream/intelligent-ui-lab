import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { multiControlReplay, runtimeFailureCases, temperatureReplay } from '../../../fixtures/runtime';
import type { ExecutionEngine, Values } from './engine';
import { createQuickJSEngine } from './quickjs';

describe('QuickJS WASM', () => {
  let engine: ExecutionEngine;

  beforeAll(async () => {
    engine = await createQuickJSEngine();
  });

  afterAll(() => {
    engine?.dispose();
  });

  it('按回放公式运行数组计算、局部函数和条件分支', async () => {
    const [original, discounted] = multiControlReplay;
    const state = { quantity: 3, note: '周五', includeExtras: true, plan: '手冲套装' };
    const expected = { total: 180, noteText: '备注：周五', noteColor: 'primary', resetDisabled: false };
    await expect(engine.evaluate(original.source, state, original.outputs)).resolves.toEqual(expected);
    await expect(engine.evaluate(discounted.source, state, discounted.outputs)).resolves.toEqual({
      ...expected, total: 171,
    });
  });

  it('保持宿主状态独立、副本可写且每次执行均有全新全局变量', async () => {
    const state = Object.freeze({ s1: 30, zero: -0 });
    await expect(engine.evaluate(
      'state.s1 = 40; globalThis.localOnly = true; return { celsius: state.s1, zero: state.zero };',
      state, ['celsius', 'zero'],
    )).resolves.toEqual({ celsius: 40, zero: -0 });
    expect(state.s1).toBe(30);
    await expect(engine.evaluate(
      'return { isolated: typeof localOnly === "undefined", celsius: state.s1 };', state, ['isolated', 'celsius'],
    )).resolves.toEqual({ isolated: true, celsius: 30 });
    const snapshot = temperatureReplay[3];
    await expect(engine.evaluate(snapshot.source, state, snapshot.outputs)).resolves.toEqual({ fahrenheit: 86 });
  });

  it.each([
    [runtimeFailureCases.promise.source, ['fahrenheit']],
    [runtimeFailureCases.nonFinite.source, ['fahrenheit', 'explanation']],
    [runtimeFailureCases.missingOutput.source, ['fahrenheit']],
    [runtimeFailureCases.extraOutput.source, ['fahrenheit']],
    ['return { get x() { throw new Error("不可读取 getter"); } };', ['x']],
    ['return { x: [] };', ['x']],
    ['return { x: undefined };', ['x']],
    ['return Object.defineProperty({}, "x", { value: 1 });', ['x']],
    ['return { x: 1, [Symbol()]: 2 };', ['x']],
    ['return Object.assign(Object.setPrototypeOf(new Map(), null), { x: 1 });', ['x']],
    ['return Object.assign(Object.setPrototypeOf(Promise.resolve(1), null), { x: 1 });', ['x']],
  ] as const)('拒绝不合法的输出 %#', async (source, outputs) => {
    await expect(engine.evaluate(source, { s1: 30 }, outputs)).rejects.toMatchObject({ code: 'output' });
  });

  it('接受无原型的普通对象并使用捕获的校验函数', async () => {
    await expect(engine.evaluate(`
      const result = Object.create(null);
      result.x = '纯数据';
      JSON.stringify = () => '无效覆盖';
      Object.getOwnPropertyDescriptor = () => undefined;
      return result;
    `, {}, ['x'])).resolves.toEqual({ x: '纯数据' });
  });

  it('按 UTF-8 限制结果，准确区分 64 KiB 与超限', async () => {
    await expect(engine.evaluate('return { x: "a".repeat(65528) };', {}, ['x']))
      .resolves.toEqual({ x: 'a'.repeat(65528) });
    await expect(engine.evaluate('return { x: "汉".repeat(21843) };', {}, ['x']))
      .rejects.toMatchObject({ code: 'limit' });
  });

  it('只打包获授权的三种集合，并保留数值、字符串及负零', async () => {
    const source = `
      Object.defineProperty(Array.prototype, 'toJSON', { get() { throw new Error('不可读取 toJSON'); } });
      Object.defineProperty(Object.prototype, 'toJSON', { get() { throw new Error('不可读取 toJSON'); } });
      const labels = ['第一项', '第二项'];
      const values = [-0, state.quantity * 2];
      const rows = labels.map((label, index) => [label, String(values[index])]);
      return { labels, values, rows, active: true };
    `;
    const state = { quantity: 3 };
    const outputs = ['labels', 'values', 'rows', 'active'];
    await expect(engine.evaluate(source, state, outputs, { labels: 'string[]', values: 'number[]', rows: 'string[][]' }))
      .resolves.toEqual({ labels: ['第一项', '第二项'], values: [-0, 6], rows: [['第一项', '0'], ['第二项', '6']], active: true });
    await expect(engine.evaluate(source, state, outputs)).rejects.toMatchObject({ code: 'output' });
    await expect(engine.evaluate(source, state, outputs, { labels: 'string[]', values: 'number[]' }))
      .rejects.toMatchObject({ code: 'output' });
  });

  it.each([
    ['number[]', 'return { x: [NaN] };'],
    ['number[]', 'return { x: [Infinity] };'],
    ['number[]', 'return { x: [1, , 3] };'],
    ['number[]', 'return { x: new Int32Array([1]) };'],
    ['number[]', 'return { x: { 0: 1, length: 1 } };'],
    ['number[]', 'return { x: Object.assign([1], { __proto__: null, extra: 2 }) };'],
    ['number[]', 'return { x: [1, "2"] };'],
    ['number[]', 'return { x: Object.defineProperty([1], 0, { get() { throw new Error("getter"); } }) };'],
    ['string[]', 'return { x: Object.defineProperty(["a"], "toJSON", { get() { throw new Error("getter"); } }) };'],
    ['string[]', 'return { x: Object.defineProperty(["a"], 0, { enumerable: false }) };'],
    ['string[][]', 'return { x: [["a"], , ["c"]] };'],
    ['string[][]', 'return { x: [[["a"]]] };'],
    ['string[][]', 'return { x: [[Object.create(null)]] };'],
    ['string[][]', 'const x = []; x.push(x); return { x };'],
  ] as const)('拒绝形状非法的 %s（%#）', async (kind, source) => {
    await expect(engine.evaluate(source, {}, ['x'], { x: kind })).rejects.toMatchObject({ code: 'output' });
  });

  it('将集合和标量按同一总预算计算', async () => {
    await expect(engine.evaluate('return { x: ["a".repeat(65526)] };', {}, ['x'], { x: 'string[]' }))
      .resolves.toEqual({ x: ['a'.repeat(65526)] });
    await expect(engine.evaluate('return { x: ["汉".repeat(21843)] };', {}, ['x'], { x: 'string[]' }))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate(
      'return { x: [["a".repeat(40000)]], y: "b".repeat(26000) };', {}, ['x', 'y'], { x: 'string[][]' },
    )).rejects.toMatchObject({ code: 'limit' });
  });

  it('集合输出授权不开放集合状态或状态访问器', async () => {
    const arrayState: unknown = { s1: [1] };
    await expect(engine.evaluate('return { x: [1] };', arrayState as Values, ['x'], { x: 'number[]' }))
      .rejects.toMatchObject({ code: 'execution' });
    const getter = vi.fn(() => 1);
    const state = Object.defineProperty({}, 's1', { get: getter, enumerable: true });
    await expect(engine.evaluate('return { x: [1] };', state, ['x'], { x: 'number[]' }))
      .rejects.toMatchObject({ code: 'execution' });
    expect(getter).not.toHaveBeenCalled();
  });

  it('对程序异常只返回脱敏诊断', async () => {
    const marker = 'TEST_ONLY_PRIVATE_MARKER';
    const error: unknown = await engine.evaluate('throw new Error(state.marker);', { marker }, [])
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'execution' });
    expect(String(error)).not.toContain(marker);
  });

  it('不提供宿主文档、存储、联网、消息或模块入口', async () => {
    await expect(engine.evaluate(`
      return {
        isolated: [typeof document, typeof localStorage, typeof fetch, typeof XMLHttpRequest,
          typeof postMessage, typeof Worker, typeof process, typeof require, typeof Proxy]
          .every((type) => type === 'undefined'),
      };
    `, {}, ['isolated'])).resolves.toEqual({ isolated: true });
    await expect(engine.evaluate(runtimeFailureCases.hostAccess.source, {}, ['fahrenheit']))
      .rejects.toMatchObject({ code: 'execution' });
    await expect(engine.evaluate('return import("demo-module");', {}, []))
      .rejects.toMatchObject({ code: 'output' });
    await expect(engine.evaluate('Promise.resolve(1).then(() => 2); return {};', {}, []))
      .rejects.toMatchObject({ code: 'execution' });
  });

  it.each([
    ['timeout', runtimeFailureCases.executionLimit.source],
    ['stack', 'function dive() { return 1 + dive(); } return { x: dive() };'],
    ['memory', 'return { x: new ArrayBuffer(32 * 1024 * 1024).byteLength };'],
  ] as const)('限制 %s，随后仍能计算', async (code, source) => {
    await expect(engine.evaluate(source, { s1: 20 }, ['x'])).rejects.toMatchObject({ code });
    await expect(engine.evaluate('return { x: state.s1 + 1 };', { s1: 20 }, ['x'])).resolves.toEqual({ x: 21 });
  });
});
