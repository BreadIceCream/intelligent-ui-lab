import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { multiControlReplay, temperatureReplay } from '../../../fixtures/runtime';
import { runtimeFailureCases } from '../../../fixtures/runtime-authoring';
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
    await expect(engine.evaluate(original.source, state, [...original.outputs, '$ui'], { ...original.collections, $ui: 'ui' }))
      .resolves.toMatchObject({ ...expected, $ui: { id: 'coffee-order-runtime', type: 'Box' } });
    await expect(engine.evaluate(discounted.source, state, [...discounted.outputs, '$ui'], { ...discounted.collections, $ui: 'ui' }))
      .resolves.toMatchObject({ ...expected, total: 171, $ui: { id: 'coffee-order-runtime', type: 'Box' } });
  });

  it('深冻结客体状态并保留可写的局部数据及全新的执行作用域', async () => {
    const state = { s1: 30, rows: [{ value: -0 }] };
    await expect(engine.evaluate(
      'state.s1 = 40; return { celsius: state.s1 };', state, ['celsius'],
    )).rejects.toMatchObject({ code: 'execution' });
    await expect(engine.evaluate(
      'state.rows[0].value = 40; return { celsius: state.rows[0].value };', state, ['celsius'],
    )).rejects.toMatchObject({ code: 'execution' });
    await expect(engine.evaluate(`
      const localOnly = { ...state.rows[0] };
      localOnly.value = 40;
      return { celsius: localOnly.value, zero: state.rows[0].value };
    `,
      state, ['celsius', 'zero'],
    )).resolves.toEqual({ celsius: 40, zero: -0 });
    expect(state).toEqual({ s1: 30, rows: [{ value: -0 }] });
    await expect(engine.evaluate(
      'return { isolated: typeof localOnly === "undefined", celsius: state.s1 };', state, ['isolated', 'celsius'],
    )).resolves.toEqual({ isolated: true, celsius: 30 });
    const snapshot = temperatureReplay[3];
    await expect(engine.evaluate(snapshot.source, state, [...snapshot.outputs, '$ui'], { ...snapshot.collections, $ui: 'ui' }))
      .resolves.toMatchObject({ fahrenheit: 86, $ui: { id: 'temperature-runtime', type: 'Box' } });
  });

  it.each([
    ['return (async () => ({ fahrenheit: 86 }))();', ['fahrenheit']],
    [runtimeFailureCases.nonFinite.source, ['fahrenheit', 'explanation']],
    [runtimeFailureCases.missingOutput.source, ['fahrenheit']],
    [runtimeFailureCases.extraOutput.source, ['fahrenheit']],
    ['return { get x() { throw new Error("不可读取 getter"); } };', ['x']],
    ['return { x: [] };', ['x']],
    ['return { x: undefined };', ['x']],
    ['return Object.defineProperty({}, "x", { value: 1 });', ['x']],
    ['const [key] = Object.getOwnPropertySymbols(Array.prototype); return { x: 1, [key]: 2 };', ['x']],
    ['return Object.assign(Object.setPrototypeOf(new Map(), null), { x: 1 });', ['x']],
    ['return Object.assign(Object.setPrototypeOf((async () => 1)(), null), { x: 1 });', ['x']],
  ] as const)('拒绝不合法的输出 %#', async (source, outputs) => {
    await expect(engine.evaluate(source, { s1: 30 }, outputs)).rejects.toMatchObject({ code: 'output' });
  });

  it('接受无原型的普通对象', async () => {
    await expect(engine.evaluate(`
      const result = Object.create(null);
      result.x = '纯数据';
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
    ['number[]', 'return { x: new Set([1]) };'],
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

  it('从结构化状态计算集合与授权数据，并拒绝读取嵌套状态访问器', async () => {
    const source = 'return { x: state.rows.map(row => row.amount), y: { rows: state.rows } };';
    const state = { rows: [{ amount: -0 }, { amount: 2 }] };
    await expect(engine.evaluate(source, state, ['x', 'y'], { x: 'number[]', y: 'data' }))
      .resolves.toEqual({ x: [-0, 2], y: state });
    await expect(engine.evaluate(source, state, ['x', 'y'], { x: 'number[]' }))
      .rejects.toMatchObject({ code: 'output' });
    const getter = vi.fn(() => 1);
    const invalid = { rows: [Object.defineProperty({}, 'amount', { get: getter, enumerable: true })] };
    await expect(engine.evaluate(source, invalid, ['x', 'y'], { x: 'number[]', y: 'data' }))
      .rejects.toMatchObject({ code: 'execution' });
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([
    'return { x: [1, , 3] };',
    'return { x: [null] };',
    'return { x: { value: Infinity } };',
    'return { x: { value: () => true } };',
    'return { x: { [Object.getOwnPropertySymbols(Array.prototype)[0]]: 1 } };',
    'return { x: { get value() { throw new Error("getter"); } } };',
    'return { x: Object.defineProperty({}, "value", {value: 1}) };',
    'return { x: { ["__proto__"]: 1 } };',
    'return { x: { $event: 1 } };',
    'return { x: Object.create({ custom: true }) };',
    'return { x: Object.setPrototypeOf(new Map(), null) };',
    'const x = new Map(); x.__proto__ = null; return { x };',
    'return { x: Object.setPrototypeOf((async () => 1)(), null) };',
    'const x = {}; x.value = [x]; return { x };',
  ])('拒绝非法的结构化输出 %#', async source => {
    await expect(engine.evaluate(source, {}, ['x'], { x: 'data' })).rejects.toMatchObject({ code: 'output' });
  });

  it.each([
    'const x = new Set(); Reflect.setPrototypeOf(x, Object.prototype); return { x };',
    'return { x: Reflect.construct(Map, [], Object) };',
  ])('在执行时拒绝未授权的 Reflect 方法 %#', async source => {
    await expect(engine.evaluate(source, {}, ['x'], { x: 'data' })).rejects.toMatchObject({ code: 'execution' });
  });

  it.each([
    { x: Array(4096).fill(0) },
    { x: '汉'.repeat(21843) },
    { x: [[Infinity]] },
    { x: [{ constructor: true }] },
    { x: Object.setPrototypeOf(new Map(), null) },
  ])('拒绝超预算或非法的结构化输入 %#', async state => {
    await expect(engine.evaluate('return {};', state as Values, [])).rejects.toMatchObject({ code: 'execution' });
  });

  it('在输入和开放数据输出中限制深度、条目数和 UTF-8 字节', async () => {
    const near = Array(4095).fill(0) as number[];
    await expect(engine.evaluate('return { x: state.x };', { x: near }, ['x'], { x: 'data' }))
      .resolves.toEqual({ x: near });
    const nested = Array.from({ length: 31 }).reduce<Values[string]>(value => [value], 0);
    await expect(engine.evaluate('return { x: state.x };', { x: nested }, ['x'], { x: 'data' }))
      .resolves.toEqual({ x: nested });
    await expect(engine.evaluate('return {};', { x: [nested] }, [])).rejects.toMatchObject({ code: 'execution' });
    await expect(engine.evaluate('return { x: [state.x] };', { x: nested }, ['x'], { x: 'data' }))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate('return { x: [state.x] };', { x: near }, ['x'], { x: 'data' }))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate('return { x: ["汉".repeat(21843)] };', {}, ['x'], { x: 'data' }))
      .rejects.toMatchObject({ code: 'limit' });
  });

  it('按标准 JSON 大小校验状态并在传输时保留负零', async () => {
    const state = { text: 'a'.repeat(65516), zero: -0 };
    expect(JSON.stringify(state).length).toBe(65536);
    await expect(engine.evaluate('return { untouched: Object.is(state.zero, -0) };', state, ['untouched']))
      .resolves.toEqual({ untouched: true });
  });

  it('在执行预算内复制并返回 256 行独立记录', async () => {
    const rows = Array.from({ length: 256 }, (_, amount) => ({ amount }));
    await expect(engine.evaluate(
      'return { rows: state.rows.map(row => ({ ...row })) };', { rows }, ['rows'], { rows: 'data' },
    ))
      .resolves.toEqual({ rows });
  });

  it('条目上限附近的计算必须完整提交或明确超时，后续求值仍然可用', async () => {
    const rows = Array.from({ length: 2047 }, (_, amount) => ({ amount }));
    const result = await engine.evaluate(
      'return { rows: state.rows.map(row => ({ ...row })) };', { rows }, ['rows'], { rows: 'data' },
    ).catch((error: unknown) => {
      expect(error).toMatchObject({ code: 'timeout' });
      return undefined;
    });
    if (result) expect(result).toEqual({ rows });
    await expect(engine.evaluate('return { count: 3 };', {}, ['count'])).resolves.toEqual({ count: 3 });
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
    await expect(engine.evaluate('import "demo-module"; return {};', {}, []))
      .rejects.toMatchObject({ code: 'execution' });
    await expect(engine.evaluate('return import("demo-module");', {}, []))
      .rejects.toMatchObject({ code: 'output' });
    await expect(engine.evaluate('(async () => { await 1; })(); return {};', {}, []))
      .rejects.toMatchObject({ code: 'execution' });
  });

  it.each([
    ['timeout', runtimeFailureCases.executionLimit.source],
    ['stack', 'function dive() { return 1 + dive(); } return { x: dive() };'],
    ['memory', 'return { x: "x".repeat(32 * 1024 * 1024).length };'],
  ] as const)('限制 %s，随后仍能计算', async (code, source) => {
    await expect(engine.evaluate(source, { s1: 20 }, ['x'])).rejects.toMatchObject({ code });
    await expect(engine.evaluate('return { x: state.s1 + 1 };', { s1: 20 }, ['x'])).resolves.toEqual({ x: 21 });
  });
});
