import { nativeGlobalNames } from '@iui/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExecutionEngine } from './engine';
import { createQuickJSEngine } from './quickjs';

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
