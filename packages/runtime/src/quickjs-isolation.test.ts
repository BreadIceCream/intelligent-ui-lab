import { nativeGlobalNames } from '@iui/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import coffeeFestival from '../../../fixtures/coffee-festival.json';
import { compileSource } from '../../compiler/src/index';
import type { ExecutionEngine } from './engine';
import { createQuickJSEngine } from './quickjs';

const reflectSurface = `return {
  methods: Object.getOwnPropertyNames(Reflect).join(','),
  symbols: Object.getOwnPropertySymbols(Reflect).length,
  frozen: Object.isFrozen(Reflect),
  keys: Reflect.ownKeys({ mode: '市集', hours: [10, 18] }).join(','),
};`;

describe('QuickJS 客体权限', () => {
  let engine: ExecutionEngine;

  beforeAll(async () => { engine = await createQuickJSEngine(); });
  afterAll(() => { engine?.dispose(); });

  it('支持共享清单声明的客体全局', async () => {
    const names = nativeGlobalNames.filter(name => name !== 'undefined');
    const checks = names.map(name => `typeof ${name} !== 'undefined'`).join(' && ');
    await expect(engine.evaluate(`return { visible: ${checks}, undefined: undefined === void 0 };`, {}, ['visible', 'undefined']))
      .resolves.toEqual({ visible: true, undefined: true });
  });

  it('仅保留结构化状态助手所需的 Reflect.ownKeys', async () => {
    await expect(engine.evaluate(reflectSurface, {}, ['methods', 'symbols', 'frozen', 'keys']))
      .resolves.toEqual({ methods: 'ownKeys', symbols: 0, frozen: true, keys: 'mode,hours' });
  });

  it('没有页面、宿主存储、网络、剪贴板或 Worker 消息入口', async () => {
    const names = [
      'window', 'self', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'caches',
      'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'clipboard', 'postMessage', 'Worker', 'MessageChannel',
      'BroadcastChannel', 'importScripts', 'crypto', 'process', 'require', 'performance', 'setTimeout',
    ];
    const checks = names.map(name => `typeof ${name} === 'undefined'`).join(' && ');
    await expect(engine.evaluate(`return { hidden: ${checks} };`, {}, ['hidden'])).resolves.toEqual({ hidden: true });
  });

  it('执行当前编译的结构化状态回调与已保存的咖啡节回调', async () => {
    const program = compileSource([
      '```js live',
      'const [hours, setHours] = useState([10, 18]);',
      '```',
      '<Button label="推迟" onClick={() => setHours(hours.map(hour => hour + 1))} />',
    ].join('\n'), 'structured-setter', 'legacy');
    const action = program.bindings[0].action!;
    await expect(engine.evaluate(action.source, program.states, ['$changes'], { $changes: 'data' }))
      .resolves.toEqual({ $changes: { hours: [11, 19] } });

    const savedAction = coffeeFestival.bindings.find(binding => binding.state === 'mode' && binding.action)!.action!;
    await expect(engine.evaluate(savedAction.source, { ...coffeeFestival.states, $event: '工作坊' }, ['$changes'],
      { $changes: 'data' })).resolves.toEqual({ $changes: { mode: '工作坊', hours: [11, 17] } });
  });

  it('结果超限后隔离上下文保持可用且权限不扩大', async () => {
    await expect(engine.evaluate('return { text: "a".repeat(70_000) };', {}, ['text']))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate(reflectSurface, {}, ['methods', 'symbols', 'frozen', 'keys']))
      .resolves.toEqual({ methods: 'ownKeys', symbols: 0, frozen: true, keys: 'mode,hours' });
  });

  it('隐藏环境入口以及各类函数和异步结果的动态构造器', async () => {
    await expect(engine.evaluate(`
      const constructor = 'con' + 'structor';
      const functions = [() => 1, async () => 1, function* () {}, async function* () {}];
      return {
        hidden: [typeof globalThis, typeof Function, typeof eval, typeof Proxy, typeof Date,
          typeof Promise, typeof SharedArrayBuffer, typeof Atomics, typeof Math.random]
          .every(type => type === 'undefined'),
        constructorsHidden: functions.every(fn => fn[constructor] === undefined),
        promiseConstructorHidden: (async () => 1)()[constructor] === undefined,
      };
    `, {}, ['hidden', 'constructorsHidden', 'promiseConstructorHidden']))
      .resolves.toEqual({ hidden: true, constructorsHidden: true, promiseConstructorHidden: true });
  });

  it('禁止新增全局、修改共享原型或替换用于验证的内建函数', async () => {
    await expect(engine.evaluate(`
      const blocked = operation => {
        try { operation(); return false; } catch (error) { return error instanceof TypeError; }
      };
      const iteratorPrototype = Object.getPrototypeOf([].values());
      return {
        builtins: blocked(() => { JSON.stringify = () => '失效'; }) &&
          blocked(() => { Object.getOwnPropertyDescriptor = () => undefined; }),
        prototypes: blocked(() => Object.defineProperty(Object.getPrototypeOf([]), 'toJSON', { value: () => '失效' })) &&
          blocked(() => Object.setPrototypeOf(iteratorPrototype, null)) &&
          blocked(() => { Object.getPrototypeOf('')["trim"] = () => '失效'; }),
        global: typeof globalThis === 'undefined',
      };
    `, {}, ['builtins', 'prototypes', 'global'])).resolves.toEqual({ builtins: true, prototypes: true, global: true });

    await expect(engine.evaluate('return { value: [3, 1].sort().join(",") };', {}, ['value']))
      .resolves.toEqual({ value: '1,3' });
  });

  it('保留局部数据操作，且同一引擎下次执行获得全新客体', async () => {
    const source = `
      const items = [3, state.value];
      items.push(2);
      items.sort((a, b) => a - b);
      const counted = new Map([['items', items.length]]);
      counted.set('items', counted.get('items') + 1);
      return { value: items.join(','), count: counted.get('items'), text: /a+/g.test('baaa') };
    `;
    const outputs = ['value', 'count', 'text'];
    await expect(engine.evaluate(source, { value: 1 }, outputs)).resolves.toEqual({ value: '1,2,3', count: 4, text: true });
    await expect(engine.evaluate(source, { value: 4 }, outputs)).resolves.toEqual({ value: '2,3,4', count: 4, text: true });
  });
});
