import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { formatNumberSource, maxStateDepth, maxStateEntries, nativeGlobalNames, reservedStateNames } from '@iui/protocol';
import {
  DefaultIntrinsics, Scope, newQuickJSWASMModuleFromVariant,
  type QuickJSContext, type QuickJSHandle, type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import { EngineError, packedBudget, uiDepth, uiEntries, type CollectionOutputKinds, type ExecutionEngine } from './engine';
import { readPackedOutputs, readCollectionKinds, readStateSnapshot } from './output-values';

const memoryLimit = 16 * 1024 * 1024;
// 512 KiB 会先触及 V8 的 Wasm 调用栈。256 KiB 让 QuickJS 能主动报错并释放运行时。
const stackLimit = 256 * 1024;
const executionLimit = 100;
const encoder = new TextEncoder();

// 先在客体内捕获校验所需的内建函数，再执行程序。源码只作为客体函数体传入。
const guestTools = `
(() => {
  "use strict";
  const compile = Function;
  const { parse, stringify } = JSON;
  const { create, defineProperty, freeze, getPrototypeOf, getOwnPropertyDescriptor, hasOwn, is, setPrototypeOf } = Object;
  const { apply, deleteProperty, ownKeys } = Reflect;
  const { isFinite } = Number;
  const { isArray, prototype: arrayPrototype } = Array;
  const objectPrototype = Object.prototype;
  const objectTag = objectPrototype.toString;
  const stringTag = Symbol.toStringTag;
  const isView = ArrayBuffer.isView;
  const internalErrorPrototype = InternalError.prototype;
  const globals = globalThis;
  const reservedNames = new Set(${JSON.stringify(reservedStateNames)});
  const maxDepth = ${maxStateDepth};
  const maxEntries = ${maxStateEntries};
  const brandChecks = [
    Map.prototype.has, Set.prototype.has, WeakMap.prototype.has, WeakSet.prototype.has,
    getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get,
    Promise.prototype.then,
  ];
  if (typeof SharedArrayBuffer === "function") {
    brandChecks.push(getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength").get);
  }
  const brandArguments = [create(null)];
  const prototypeOverrides = new WeakSet();

  // 记录原型变更，只对可能伪装成普通记录的对象探测内部槽。
  defineProperty(Object, "setPrototypeOf", {
    value(object, prototype) {
      const result = setPrototypeOf(object, prototype);
      if (typeof object === "object" && object !== null) prototypeOverrides.add(object);
      return result;
    },
  });
  const { set: legacySetPrototype } = getOwnPropertyDescriptor(objectPrototype, "__proto__");
  defineProperty(objectPrototype, "__proto__", {
    set(prototype) {
      apply(legacySetPrototype, this, [prototype]);
      if (typeof this === "object" && this !== null) prototypeOverrides.add(this);
    },
  });

  // 可信编译入口只留在闭包内。切断四类函数的构造器和异步结果的 Promise 构造器。
  const functionPrototypes = [
    compile.prototype, getPrototypeOf(async function () {}),
    getPrototypeOf(function* () {}), getPrototypeOf(async function* () {}),
  ];
  for (const prototype of [...functionPrototypes, Promise.prototype]) {
    defineProperty(prototype, "constructor", { value: undefined, writable: false, configurable: false });
  }

  // 迭代器等可以由字面量或普通数据方法获得，未必能从全局构造器枚举到。
  const iterator = [].values();
  const primordialRoots = [globals, ...functionPrototypes, Promise.prototype, internalErrorPrototype,
    getPrototypeOf(iterator), getPrototypeOf(iterator.map(value => value)), getPrototypeOf(""[Symbol.iterator]()),
    getPrototypeOf(new Map().entries()), getPrototypeOf(new Set().values()), getPrototypeOf("".matchAll(/./g)),
    getPrototypeOf((function* () {})()), getPrototypeOf((async function* () {})()),
  ];

  // 已保存的结构化状态回调直接调用 Reflect.ownKeys。迁移这些回调之前保留这一入口。
  // 其余 Reflect 原语只供可信闭包使用。客体的其他全局来自共享清单。
  for (const key of ownKeys(Reflect)) {
    if (key !== "ownKeys" && !deleteProperty(Reflect, key)) throw new TypeError("无法限制 Reflect");
  }
  defineProperty(globals, "formatNumber", { value: (${formatNumberSource}) });
  const visibleGlobals = new Set(${JSON.stringify([...nativeGlobalNames, 'Reflect'])});
  for (const key of ownKeys(globals)) {
    if (!visibleGlobals.has(key) && !deleteProperty(globals, key)) throw new TypeError("无法限制全局对象");
  }
  if (!deleteProperty(Math, "random")) throw new TypeError("无法限制随机数入口");

  // 只在模型运行前遍历可信对象，按属性描述符取值，冻结内建而不冻结程序自己的局部数据。
  const seen = new Set();
  while (primordialRoots.length) {
    const object = primordialRoots.pop();
    if (object === null || (typeof object !== "object" && typeof object !== "function") || seen.has(object)) continue;
    seen.add(object);
    primordialRoots.push(getPrototypeOf(object));
    for (const key of ownKeys(object)) {
      const descriptor = getOwnPropertyDescriptor(object, key);
      if (hasOwn(descriptor, "value")) primordialRoots.push(descriptor.value);
      else primordialRoots.push(descriptor.get, descriptor.set);
    }
    freeze(object);
  }

  function freezeState(value) {
    if (typeof value !== "object" || value === null) return value;
    for (const key of ownKeys(value)) freezeState(getOwnPropertyDescriptor(value, key).value);
    return freeze(value);
  }

  function isRecord(value) {
    if (typeof value !== "object" || value === null || value === globals) return false;
    const prototype = getPrototypeOf(value);
    if (prototype !== objectPrototype && prototype !== null) return false;
    if (isArray(value) || isView(value) || hasOwn(value, "constructor") || hasOwn(value, stringTag)) return false;
    if (apply(objectTag, value, []) !== "[object Object]") return false;
    if (!prototypeOverrides.has(value)) return true;
    for (let index = 0; index < brandChecks.length; index++) {
      try {
        apply(brandChecks[index], value, brandArguments);
        return false;
      } catch {
        // 无对应内部槽的普通对象会被这些内建方法拒绝。
      }
    }
    return true;
  }

  return {
    run(source, state) {
      return compile("state", '"use strict";\\n' + parse(source))(freezeState(parse(state)));
    },
    pack(result, declared, kinds, limit) {
      let ui = false;
      if (!isRecord(result)) return undefined;
      const expected = parse(declared);
      const collections = parse(kinds);
      if (ownKeys(result).length !== expected.length) return undefined;
      const seen = create(null);
      const overBudget = create(null);
      const parents = new Set();
      const chunks = [];
      let length = 0;
      let entries = 0;

      function append(text) {
        length += text.length;
        if (length > limit) throw overBudget;
        chunks.push(text);
      }

      function countEntries(count) {
        entries += count;
        if (entries > (ui ? ${uiEntries} : maxEntries)) throw overBudget;
      }

      function dataField(object, key) {
        const descriptor = getOwnPropertyDescriptor(object, key);
        if (descriptor && descriptor.enumerable && hasOwn(descriptor, "value")) return descriptor.value;
      }

      function scalar(value, expectedType) {
        const type = typeof value;
        if ((expectedType && type !== expectedType) ||
            (type !== "string" && type !== "boolean" && (type !== "number" || !isFinite(value)))) return false;
        if (type === "string" && value.length > limit - length) throw overBudget;
        append(is(value, -0) ? "-0" : stringify(value));
        return true;
      }

      function array(value, readItem, structured = false) {
        if (!isArray(value) || getPrototypeOf(value) !== arrayPrototype) return false;
        const size = getOwnPropertyDescriptor(value, "length").value;
        if (size > limit - length) throw overBudget;
        if (structured) countEntries(size);
        if (ownKeys(value).length !== size + 1) return false;
        append("[");
        for (let index = 0; index < size; index++) {
          if (index > 0) append(",");
          if (!readItem(dataField(value, index))) return false;
        }
        append("]");
        return true;
      }

      function data(value, depth) {
        if (depth > (ui ? ${uiDepth} : maxDepth)) throw overBudget;
        if (typeof value !== "object" || value === null) return scalar(value);
        if (parents.has(value)) return false;
        parents.add(value);
        try {
          if (isArray(value)) return array(value, item => data(item, depth + 1), true);
          if (!isRecord(value)) return false;
          const keys = ownKeys(value);
          countEntries(keys.length);
          append("{");
          for (let index = 0; index < keys.length; index++) {
            const key = keys[index];
            if (typeof key !== "string" || reservedNames.has(key)) return false;
            if (index > 0) append(",");
            scalar(key);
            append(":");
            if (!data(dataField(value, key), depth + 1)) return false;
          }
          append("}");
          return true;
        } finally {
          parents.delete(value);
        }
      }

      function choices(value, allowRecords) {
        const values = new Set();
        let records;
        return array(value, item => {
          const record = typeof item !== "string";
          if (records !== undefined && records !== record) return false;
          records = record;
          if (record && (!allowRecords || !isRecord(item) || ownKeys(item).length !== 2)) return false;
          const label = record ? dataField(item, "label") : item;
          const key = record ? dataField(item, "value") : item;
          if (typeof label !== "string" || !label.trim() || typeof key !== "string" || !key.trim() || values.has(key)) return false;
          values.add(key);
          return record ? data(item, 2) : scalar(item, "string");
        }) && values.size > 0;
      }

      try {
        append("{");
        for (let index = 0; index < expected.length; index++) {
          const key = expected[index];
          if (typeof key !== "string" || reservedNames.has(key) || hasOwn(seen, key)) return undefined;
          seen[key] = true;
          if (index > 0) append(",");
          scalar(key);
          append(":");
          const value = dataField(result, key);
          const kind = collections !== null && hasOwn(collections, key) ? collections[key] : undefined;
          let valid;
          switch (kind) {
            case "number[]": valid = array(value, item => scalar(item, "number")); break;
            case "string[]": valid = array(value, item => scalar(item, "string")); break;
            case "string[][]": valid = array(value, row => array(row, item => scalar(item, "string"))); break;
            case "option[]": valid = choices(value, true); break;
            case "stringOption[]": valid = choices(value, false); break;
            case "ui": {
              if (key !== "$ui") return undefined;
              const saved = entries;
              entries = 0;
              ui = true;
              valid = data(value, 1);
              ui = false;
              entries = saved;
              break;
            }
            case "data":
              countEntries(1);
              valid = data(value, 1);
              break;
            default: valid = scalar(value);
          }
          if (!valid) return undefined;
        }
        append("}");
        return chunks.join("");
      } catch (error) {
        if (error === overBudget) return false;
        throw error;
      }
    },
    errorKind(error) {
      if (typeof error !== "object" || error === null || getPrototypeOf(error) !== internalErrorPrototype) return 0;
      const message = getOwnPropertyDescriptor(error, "message");
      if (!message || !hasOwn(message, "value")) return 0;
      if (message.value === "out of memory") return 1;
      if (message.value === "stack overflow") return 2;
      return 0;
    },
  };
})()
`;

function evaluate(
  wasm: QuickJSWASMModule,
  source: string,
  state: string,
  outputs: readonly string[],
  collections: CollectionOutputKinds | undefined,
  discardModule: () => void,
): string {
  const scope = new Scope();
  let trapped = false;
  try {
    const runtime = scope.manage(wasm.newRuntime());
    runtime.setMemoryLimit(memoryLimit);
    runtime.setMaxStackSize(stackLimit);
    runtime.removeModuleLoader();
    // Proxy 的反射操作可能触发客体代码，枚举返回值时不允许这类对象。
    const context = scope.manage(runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Proxy: false } }));
    const setup = context.evalCode(guestTools, 'runtime-bootstrap.js');
    if (setup.error) {
      scope.manage(setup.error);
      throw new EngineError('startup');
    }
    const tools = scope.manage(setup.value);
    const run = scope.manage(context.getProp(tools, 'run'));
    const pack = scope.manage(context.getProp(tools, 'pack'));
    const errorKind = scope.manage(context.getProp(tools, 'errorKind'));
    const guestSource = scope.manage(context.newString(JSON.stringify(source)));
    const guestState = scope.manage(context.newString(state));
    const guestOutputs = scope.manage(context.newString(JSON.stringify(outputs)));
    const guestCollections = scope.manage(context.newString(JSON.stringify(collections ?? null)));
    const guestLimit = scope.manage(context.newNumber(packedBudget(collections)));
    const deadline = performance.now() + executionLimit;
    const expired = () => performance.now() >= deadline;
    runtime.setInterruptHandler(expired);

    function read(result: ReturnType<QuickJSContext['callFunction']>): QuickJSHandle {
      if (result.error) {
        const error = scope.manage(result.error);
        if (expired()) throw new EngineError('timeout');
        const classified = context.callFunction(errorKind, context.undefined, error);
        if (classified.error) {
          scope.manage(classified.error);
          throw new EngineError(expired() ? 'timeout' : 'execution');
        }
        const category = context.getNumber(scope.manage(classified.value));
        if (category === 1) throw new EngineError('memory');
        if (category === 2) throw new EngineError('stack');
        throw new EngineError('execution');
      }
      const value = scope.manage(result.value);
      if (expired()) throw new EngineError('timeout');
      return value;
    }

    const result = read(context.callFunction(run, context.undefined, guestSource, guestState));
    const promise = context.getPromiseState(result);
    if (promise.type === 'fulfilled' && !promise.notAPromise) scope.manage(promise.value);
    if (promise.type === 'rejected') scope.manage(promise.error);
    if (promise.type !== 'fulfilled' || !promise.notAPromise) throw new EngineError('output');
    if (runtime.hasPendingJob()) throw new EngineError('execution');

    const packed = read(context.callFunction(pack, context.undefined, result, guestOutputs, guestCollections, guestLimit));
    const type = context.typeof(packed);
    if (type === 'boolean') throw new EngineError('limit');
    if (type !== 'string') throw new EngineError('output');
    const json = context.getString(packed);
    if (encoder.encode(json).byteLength > packedBudget(collections)) throw new EngineError('limit');
    return json;
  } catch (error) {
    const stackTrap = error instanceof Error &&
      (error.message === 'Maximum call stack size exceeded' || error.message === 'too much recursion');
    if (stackTrap || error instanceof WebAssembly.RuntimeError) {
      // 宿主陷阱打断了 C 调用的清理过程。此处只能丢弃完整的 Wasm 实例。
      trapped = true;
      discardModule();
      throw new EngineError(stackTrap ? 'stack' : 'execution');
    }
    throw error;
  } finally {
    if (!trapped) {
      try {
        scope.dispose();
      } catch {
        discardModule();
        throw new EngineError('execution');
      }
    }
  }
}

async function loadModule(): Promise<QuickJSWASMModule> {
  try {
    return await newQuickJSWASMModuleFromVariant(variant);
  } catch {
    throw new EngineError('startup');
  }
}

export async function createQuickJSEngine(): Promise<ExecutionEngine> {
  let current: Promise<QuickJSWASMModule> | undefined = loadModule();
  await current;
  let disposed = false;

  const evaluatePacked: NonNullable<ExecutionEngine['evaluatePacked']> = async (source, state, outputs, collections) => {
    try {
      const snapshot = readStateSnapshot(state);
      if (snapshot === undefined) throw new EngineError('execution');
      const kinds = collections === undefined ? undefined : readCollectionKinds(collections, outputs);
      if (collections !== undefined && kinds === undefined) throw new EngineError('output');
      let loading: Promise<QuickJSWASMModule>;
      let wasm: QuickJSWASMModule;
      do {
        if (disposed) throw new EngineError('startup');
        loading = current ??= loadModule();
        try {
          wasm = await loading;
        } catch (error) {
          if (loading === current) current = undefined;
          throw error;
        }
      } while (loading !== current);

      return evaluate(wasm, source, snapshot.json, outputs, kinds, () => { current = undefined; });
    } catch (error) {
      if (error instanceof EngineError) throw error;
      throw new EngineError('execution');
    }
  };
  return {
    evaluatePacked,
    async evaluate(source, state, outputs, collections) {
      const json = await evaluatePacked(source, state, outputs, collections);
      const checked = readPackedOutputs(json, outputs, collections);
      if (!checked.ok) throw new EngineError(checked.code);
      return checked.outputs;
    },
    dispose() {
      disposed = true;
      current = undefined;
    },
  };
}
