import { describe, expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { callbackMethods, dataCall, dataCapabilityText, dataMethods, forbiddenMethods, reviewedIntrinsics } from './data-intrinsics';

describe('QuickJS 原生数据能力', () => {
  it('核对锁定引擎的每个自有原型函数均已分类', async () => {
    const receivers = Object.keys(reviewedIntrinsics) as (keyof typeof reviewedIntrinsics)[];
    const engine = await createQuickJSEngine();
    try {
      const actual = await engine.evaluate(String.raw`
        const names = proto => Reflect.ownKeys(proto)
          .filter(key => typeof Object.getOwnPropertyDescriptor(proto, key).value === "function")
          .map(key => typeof key === "string" ? key : "[" + String(key) + "]").sort().join("\n");
        return {${receivers.map(name => `${name}: names(${name}.prototype)`).join(',')}};
      `, {}, receivers);
      for (const receiver of receivers) {
        expect(actual[receiver]).toBe(Object.keys(reviewedIntrinsics[receiver]).sort().join('\n'));
      }
      expect([...callbackMethods].every(name => dataMethods.has(name))).toBe(true);
      expect([...callbackMethods].every(name => {
        const array = reviewedIntrinsics.Array;
        return array[name as keyof typeof array] === 'callback';
      })).toBe(true);
      expect([...forbiddenMethods].some(name => dataMethods.has(name))).toBe(false);
      expect(dataCapabilityText).toContain('findLast');
      expect(new TextEncoder().encode(dataCall).byteLength).toBeLessThan(3 * 1024);
    } finally {
      engine.dispose();
    }
  });

  it('在所有接收者上保留原生语义和非变异数组行为', async () => {
    const engine = await createQuickJSEngine();
    try {
      const actual = await engine.evaluate(`${dataCall}
        const original = [3, 1, 2];
        const sorted = $data(original, "toSorted", (a, b) => a - b);
        const replaced = $data(original, "with", -1, 7);
        const text = $data($data("  苹果，香蕉  ", "trim"), "split", "，");
        return {
          original: $data(original, "join", ","),
          changed: $data(replaced, "join", ","),
          sorted: $data(sorted, "join", ","),
          ends: $data($data(text, "at", -1), "endsWith", "蕉"),
          replaced: $data("aaa", "replaceAll", "a", "b"),
          found: $data(original, "findLast", item => item > 1),
          decimal: $data(3.125, "toFixed", 2),
          boolean: $data(true, "toString"),
        };
      `, {}, ['original', 'changed', 'sorted', 'ends', 'replaced', 'found', 'decimal', 'boolean']);
      expect(actual).toEqual({ original: '3,1,2', changed: '3,1,7', sorted: '1,2,3', ends: true,
        replaced: 'bbb', found: 2, decimal: '3.13', boolean: 'true' });
    } finally {
      engine.dispose();
    }
  });

  it('使用已捕获的内建函数并拒绝假接收者、突变和正则参数', async () => {
    const engine = await createQuickJSEngine();
    try {
      const actual = await engine.evaluate(`${dataCall}
        const input = [7, 9];
        let invoked = false;
        const user = () => { invoked = true; };
        Object.defineProperty(input, "includes", { get: user });
        Object.defineProperty(input, "join", { get: user });
        Array.prototype.includes = user;
        const rejected = callback => {
          try { callback(); return false; } catch (error) { return error instanceof TypeError; }
        };
        return {
          real: $data(input, "includes", 7),
          object: rejected(() => $data({ includes: user }, "includes", 7)),
          boxed: rejected(() => $data(new String("text"), "includes", "t")),
          inherited: rejected(() => $data(input, "toString")),
          mutable: rejected(() => $data(input, "push", 3)),
          regexMethod: rejected(() => $data("abc", "match", "a")),
          regexArgument: rejected(() => $data("abc", "split", /a/)),
          replacementCallback: rejected(() => $data("abc", "replace", "a", user)),
          invoked,
        };
      `, {}, ['real', 'object', 'boxed', 'inherited', 'mutable', 'regexMethod', 'regexArgument', 'replacementCallback', 'invoked']);
      expect(actual).toEqual({ real: true, object: true, boxed: true, inherited: true, mutable: true,
        regexMethod: true, regexArgument: true, replacementCallback: true, invoked: false });
    } finally {
      engine.dispose();
    }
  });

  it('原生方法产生的结果仍受运行时输出预算约束', async () => {
    const engine = await createQuickJSEngine();
    try {
      await expect(engine.evaluate(`${dataCall} return { value: $data("x", "repeat", 65537) };`, {}, ['value']))
        .rejects.toMatchObject({ code: 'limit' });
    } finally {
      engine.dispose();
    }
  });
});
