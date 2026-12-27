import { isCollectionKind, type CollectionKind, type Scalar } from '@iui/protocol';
import { outputBudget, type CollectionOutputKinds, type OutputValues, type Values } from './engine';

type OutputResult = { ok: true; outputs: OutputValues } | { ok: false; code: 'output' | 'limit'; name?: string };

const encoder = new TextEncoder();
const overBudget = Symbol('output budget');

export function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function hasRecordPrototype(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readField(value: object, key: string | number): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor?.enumerable && Object.hasOwn(descriptor, 'value')) return descriptor.value;
}

export function readStateValues(value: unknown): Values | undefined {
  try {
    if (!hasRecordPrototype(value)) return;
    const state: Values = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return;
      const field = readField(value, key);
      if (!isScalar(field)) return;
      state[key] = field;
    }
    return state;
  } catch {
    return;
  }
}

export function readCollectionKinds(value: unknown, names: readonly string[]): CollectionOutputKinds | undefined {
  try {
    if (!hasRecordPrototype(value)) return;
    const keys = Reflect.ownKeys(value);
    if (keys.length > names.length) return;
    const expected = new Set(names);
    const collections: Record<string, CollectionKind> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== 'string' || !expected.has(key)) return;
      const kind = readField(value, key);
      if (typeof kind !== 'string' || !isCollectionKind(kind)) return;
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
  let json = '';
  function append(text: string): void {
    if (json.length + text.length > outputBudget) throw overBudget;
    json += text;
  }

  // 仅序列化原始值，避免读取数组或结果对象的 toJSON。
  function writeScalar<T extends Scalar>(scalar: T): T {
    if (typeof scalar === 'string' && scalar.length > outputBudget - json.length) throw overBudget;
    append(Object.is(scalar, -0) ? '-0' : JSON.stringify(scalar));
    return scalar;
  }

  function readArray<T>(input: unknown, readItem: (item: unknown) => T | undefined): T[] | undefined {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return;
    const length: unknown = Object.getOwnPropertyDescriptor(input, 'length')?.value;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return;
    if (length > outputBudget - json.length) throw overBudget;
    if (Reflect.ownKeys(input).length !== length + 1) return;

    const array: T[] = [];
    append('[');
    for (let index = 0; index < length; index++) {
      if (index > 0) append(',');
      const item = readItem(readField(input, index));
      if (item === undefined) return;
      array.push(item);
    }
    append(']');
    return array;
  }

  function readString(item: unknown): string | undefined {
    if (typeof item === 'string') return writeScalar(item);
  }

  function readNumber(item: unknown): number | undefined {
    if (typeof item === 'number' && Number.isFinite(item)) return writeScalar(item);
  }

  try {
    if (!hasRecordPrototype(value) || Reflect.ownKeys(value).length !== names.length) {
      return { ok: false, code: 'output' };
    }
    const outputs: OutputValues = Object.create(null);
    append('{');
    for (const name of names) {
      if (Object.hasOwn(outputs, name)) return { ok: false, code: 'output' };
      if (json.length > 1) append(',');
      writeScalar(name);
      append(':');
      const field = readField(value, name);
      const kind = collections !== undefined && Object.hasOwn(collections, name) ? collections[name] : undefined;
      let output: OutputValues[string] | undefined;
      switch (kind) {
        case 'number[]': output = readArray(field, readNumber); break;
        case 'string[]': output = readArray(field, readString); break;
        case 'string[][]': output = readArray(field, (row) => readArray(row, readString)); break;
        default: output = isScalar(field) ? writeScalar(field) : undefined;
      }
      if (output === undefined) return { ok: false, code: 'output', name };
      outputs[name] = output;
    }
    append('}');
    if (encoder.encode(json).byteLength > outputBudget) return { ok: false, code: 'limit' };
    return { ok: true, outputs };
  } catch (error) {
    return { ok: false, code: error === overBudget ? 'limit' : 'output' };
  }
}
