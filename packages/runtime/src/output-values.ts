import {
  isChoiceOptions, isCollectionKind, isReservedStateName, maxStateBytes, maxStateDepth, maxStateEntries,
  type Scalar, type StateValue,
} from '@iui/protocol';
import { outputBudget, packedBudget, uiBudget, uiDepth, uiEntries, type CollectionOutputKinds, type OutputValues, type Values } from './engine';

type OutputResult = { ok: true; outputs: OutputValues } | { ok: false; code: 'output' | 'limit'; name?: string };

const encoder = new TextEncoder();
const overBudget = Symbol('data budget');
const internalStateNames = new Set(['$target', '$event', '$writes']);
const recordBrandChecks = [
  Map.prototype.has, Set.prototype.has, WeakMap.prototype.has, WeakSet.prototype.has,
  Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')?.get,
  typeof SharedArrayBuffer === 'undefined'
    ? undefined
    : Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength')?.get,
];
const brandArguments = [Object.create(null)];
// JSON.parse 与本模块新建的记录没有 Map 等内部槽。只记住这一事实，
// 每次过界仍重新检查原型、字段描述符、内容、深度与字节预算。
const plainOrigins = new WeakSet<object>();

export function readPackedOutputs(
  json: string, names: readonly string[], collections?: CollectionOutputKinds,
): OutputResult {
  if (typeof json !== 'string') return { ok: false, code: 'output' };
  const limit = packedBudget(collections);
  if (json.length > limit || encoder.encode(json).byteLength > limit) return { ok: false, code: 'limit' };
  try {
    const data: unknown = JSON.parse(json, (_name, value: unknown) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) plainOrigins.add(value);
      return value;
    });
    return readOutputValues(data, names, collections);
  } catch {
    return { ok: false, code: 'output' };
  }
}

export function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function isPlainRecord(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (ArrayBuffer.isView(value) || Object.hasOwn(value, Symbol.toStringTag) ||
      Object.hasOwn(Object.prototype, Symbol.toStringTag) ||
      Object.prototype.toString.call(value) !== '[object Object]') return false;
  if (plainOrigins.has(value)) return true;
  for (const check of recordBrandChecks) {
    if (check === undefined) continue;
    try {
      Reflect.apply(check, value, brandArguments);
      return false;
    } catch {
      // 普通对象没有这些内建对象的内部槽。
    }
  }
  // 内建槽不能后加。对象内容、原型及字段仍在每次使用时检查。
  plainOrigins.add(value);
  return true;
}

function readField(value: object, key: string | number): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor?.enumerable && Object.hasOwn(descriptor, 'value')) return descriptor.value;
}

// 用同一次遍历校验并复制。只序列化已验证的原始值，不读取输入的 toJSON。
class DataReader {
  private json = '';
  private transportBytes = 0;
  private entries = 0;
  private readonly parents = new Set<object>();

  constructor(private readonly budget: number, private readonly state = false, private readonly ui = false) {}

  append(text: string): void {
    if (this.json.length + text.length - this.transportBytes > this.budget) throw overBudget;
    this.json += text;
  }

  finish(): string {
    if (encoder.encode(this.json).byteLength - this.transportBytes > this.budget) throw overBudget;
    return this.json;
  }

  countEntries(count: number): void {
    this.entries += count;
    if (this.entries > (this.ui ? uiEntries : maxStateEntries)) throw overBudget;
  }

  writeScalar<T extends Scalar>(scalar: T): T {
    if (typeof scalar === 'string' && scalar.length > this.budget - this.json.length + this.transportBytes) throw overBudget;
    // 状态按标准 JSON 计费，传送到客体时仍保留负零。
    if (this.state && Object.is(scalar, -0)) this.transportBytes++;
    this.append(Object.is(scalar, -0) ? '-0' : JSON.stringify(scalar));
    return scalar;
  }

  readArray<T>(input: unknown, readItem: (item: unknown) => T | undefined, structured = false): T[] | undefined {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return;
    const length: unknown = Object.getOwnPropertyDescriptor(input, 'length')?.value;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return;
    if (length > this.budget - this.json.length + this.transportBytes) throw overBudget;
    if (structured) this.countEntries(length);
    if (Reflect.ownKeys(input).length !== length + 1) return;

    const array: T[] = [];
    this.append('[');
    for (let index = 0; index < length; index++) {
      if (index > 0) this.append(',');
      const item = readItem(readField(input, index));
      if (item === undefined) return;
      array.push(item);
    }
    this.append(']');
    return array;
  }

  readRecord(input: object, depth: number, allowInternalNames = false): Values | undefined {
    const keys = Reflect.ownKeys(input);
    this.countEntries(keys.length);
    const result: Values = Object.create(null);
    plainOrigins.add(result);
    this.append('{');
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      if (typeof key !== 'string' ||
          (isReservedStateName(key) && !(allowInternalNames && internalStateNames.has(key)))) return;
      if (index > 0) this.append(',');
      this.writeScalar(key);
      this.append(':');
      const entry = this.readData(readField(input, key), depth + 1);
      if (entry === undefined) return;
      result[key] = entry;
    }
    this.append('}');
    return result;
  }

  readData(input: unknown, depth: number): StateValue | undefined {
    if (depth > (this.ui ? uiDepth : maxStateDepth)) throw overBudget;
    if (isScalar(input)) return this.writeScalar(input);
    if (typeof input !== 'object' || input === null || this.parents.has(input)) return;

    this.parents.add(input);
    try {
      if (Array.isArray(input)) return this.readArray(input, item => this.readData(item, depth + 1), true);
      if (isPlainRecord(input)) return this.readRecord(input, depth);
    } finally {
      this.parents.delete(input);
    }
  }
}

export function readStateSnapshot(value: unknown): { values: Values; json: string } | undefined {
  try {
    if (!isPlainRecord(value)) return;
    const reader = new DataReader(maxStateBytes, true);
    const values = reader.readRecord(value, 0, true);
    if (values !== undefined) return { values, json: reader.finish() };
  } catch {
    return;
  }
}

export function readCollectionKinds(value: unknown, names: readonly string[]): CollectionOutputKinds | undefined {
  try {
    if (!isPlainRecord(value)) return;
    const keys = Reflect.ownKeys(value);
    if (keys.length > names.length) return;
    const expected = new Set(names);
    const collections: Record<string, CollectionOutputKinds[string]> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== 'string' || !expected.has(key)) return;
      const kind = readField(value, key);
      if (kind === 'ui' && key === '$ui') { collections[key] = kind; continue; }
      if (kind !== 'data' && kind !== 'stringOption[]' && (typeof kind !== 'string' || !isCollectionKind(kind))) return;
      collections[key] = kind;
    }
    return collections;
  } catch {
    return;
  }
}

export function readOutputValues(
  value: unknown, names: readonly string[], collections?: CollectionOutputKinds,
): OutputResult {
  const reader = new DataReader(outputBudget);
  const readString = (item: unknown) => typeof item === 'string' ? reader.writeScalar(item) : undefined;
  const readNumber = (item: unknown) =>
    typeof item === 'number' && Number.isFinite(item) ? reader.writeScalar(item) : undefined;

  try {
    if (!isPlainRecord(value) || Reflect.ownKeys(value).length !== names.length) {
      return { ok: false, code: 'output' };
    }
    const outputs: OutputValues = Object.create(null);
    plainOrigins.add(outputs);
    reader.append('{');
    for (const [index, name] of names.entries()) {
      if (isReservedStateName(name) || Object.hasOwn(outputs, name)) return { ok: false, code: 'output' };
      if (name === '$ui' && collections?.$ui === 'ui') {
        const ui = new DataReader(uiBudget, false, true);
        const tree = ui.readData(readField(value, name), 1);
        if (tree === undefined) return { ok: false, code: 'output', name };
        ui.finish();
        outputs[name] = tree;
        continue;
      }
      if (index > 0) reader.append(',');
      reader.writeScalar(name);
      reader.append(':');
      const field = readField(value, name);
      const kind = collections !== undefined && Object.hasOwn(collections, name) ? collections[name] : undefined;
      let output: StateValue | undefined;
      switch (kind) {
        case 'number[]': output = reader.readArray(field, readNumber); break;
        case 'string[]': output = reader.readArray(field, readString); break;
        case 'string[][]': output = reader.readArray(field, row => reader.readArray(row, readString)); break;
        case 'option[]':
        case 'stringOption[]': {
          const options = reader.readArray(field, item => typeof item === 'string' ? readString(item) :
            kind === 'option[]' ? reader.readData(item, 2) : undefined);
          if (isChoiceOptions(options)) output = options;
          break;
        }
        case 'data':
          reader.countEntries(1);
          output = reader.readData(field, 1);
          break;
        default: output = isScalar(field) ? reader.writeScalar(field) : undefined;
      }
      if (output === undefined) return { ok: false, code: 'output', name };
      outputs[name] = output;
    }
    reader.append('}');
    reader.finish();
    return { ok: true, outputs };
  } catch (error) {
    return { ok: false, code: error === overBudget ? 'limit' : 'output' };
  }
}
