import {
  isEngineErrorCode, type CollectionOutputKinds, type EngineErrorCode, type OutputValues, type Values,
} from './engine';
import { readCollectionKinds, readStateSnapshot } from './output-values';

export type WorkerRequest = {
  type: 'evaluate';
  id: number;
  source: string;
  state: Values;
  outputs: string[];
  collections?: CollectionOutputKinds;
};

export type WorkerReply<Result = OutputValues> =
  | { type: 'ready' }
  | { type: 'fault'; code: 'startup' | 'worker' }
  | { type: 'result'; id: number; values: Result }
  | { type: 'packed'; id: number; json: string }
  | { type: 'error'; id: number; code: EngineErrorCode };

function readRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return;

  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const result: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (typeof key !== 'string') return;
      const field = descriptors[key];
      if (!field.enumerable || !Object.hasOwn(field, 'value')) return;
      result[key] = field.value;
    }
    return result;
  } catch {
    return;
  }
}

function hasFields(data: Record<string, unknown>, ...fields: string[]): boolean {
  return Object.keys(data).length === fields.length && fields.every((key) => Object.hasOwn(data, key));
}

function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readOutputNames(value: unknown): string[] | undefined {
  try {
    if (!Array.isArray(value)) return;
    const length: unknown = Object.getOwnPropertyDescriptor(value, 'length')?.value;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).length !== length + 1) return;
    const names = new Set<string>();
    for (let index = 0; index < length; index++) {
      const field = Object.hasOwn(descriptors, index) ? descriptors[index] : undefined;
      if (!field?.enumerable || !Object.hasOwn(field, 'value') || typeof field.value !== 'string' ||
          field.value.trim() === '' || names.has(field.value)) return;
      names.add(field.value);
    }
    return [...names];
  } catch {
    return;
  }
}

export function readRequest(value: unknown): WorkerRequest | undefined {
  const message = readRecord(value);
  if (message === undefined) return;
  const fields = ['type', 'id', 'source', 'state', 'outputs'];
  const hasCollections = Object.hasOwn(message, 'collections');
  if (hasCollections) fields.push('collections');
  if (!hasFields(message, ...fields)) return;
  const { type, id, source } = message;
  if (type !== 'evaluate' || !isRequestId(id) || typeof source !== 'string') return;
  const snapshot = readStateSnapshot(message.state);
  const outputs = readOutputNames(message.outputs);
  if (snapshot === undefined || outputs === undefined) return;

  const request: WorkerRequest = { type, id, source, state: snapshot.values, outputs };
  if (!hasCollections) return request;
  const collections = readCollectionKinds(message.collections, outputs);
  if (collections !== undefined) return { ...request, collections };
}

export function readReply(value: unknown): WorkerReply<unknown> | undefined {
  const message = readRecord(value);
  if (message === undefined) return;
  const { type, id, code } = message;

  if (type === 'ready' && hasFields(message, 'type')) return { type };
  if (type === 'fault' && hasFields(message, 'type', 'code') && (code === 'startup' || code === 'worker')) {
    return { type, code };
  }
  if (!isRequestId(id)) return;
  if (type === 'packed' && hasFields(message, 'type', 'id', 'json') && typeof message.json === 'string') {
    return { type, id, json: message.json };
  }
  if (type === 'error' && hasFields(message, 'type', 'id', 'code') && isEngineErrorCode(code)) return { type, id, code };
  if (type === 'result' && hasFields(message, 'type', 'id', 'values')) {
    return { type, id, values: message.values };
  }
}
