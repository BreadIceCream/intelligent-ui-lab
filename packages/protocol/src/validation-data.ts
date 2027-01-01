import type { Diagnostic, ValidationDiagnosticReason } from './types';

export type Site = Omit<Diagnostic, 'message' | 'reason'>;
export type DataObject = Record<string, unknown>;
type Descriptors = Record<PropertyKey, PropertyDescriptor | undefined>;

export class ValidationError extends Error {
  constructor(readonly diagnostic: Diagnostic, reason?: ValidationDiagnosticReason) {
    super(diagnostic.message);
    // Keep the transport and inspection shape of the validation result unchanged.
    if (reason) Object.defineProperty(diagnostic, 'reason', { value: reason });
  }
}

export function fail(site: Site, message: string, reason?: ValidationDiagnosticReason): never {
  throw new ValidationError({ ...site, message }, reason);
}

export function atField(site: Site, key: PropertyKey): Site {
  const name = String(key);
  if (typeof key === 'symbol') {
    return { ...site, path: `${site.path}[${name}]` };
  }
  const suffix = /^[A-Za-z_$][\w$]*$/u.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
  return { ...site, path: site.path + suffix };
}

export function atIndex(site: Site, index: number): Site {
  return { ...site, path: `${site.path}[${index}]` };
}

function describe(value: unknown, site: Site, kind: 'object' | 'array'): Descriptors {
  const message = kind === 'array' ? '必须是普通数组' : '必须是普通对象';
  const reason = kind === 'array' ? { code: 'validate.array' as const } : undefined;
  if (typeof value !== 'object' || value === null) {
    fail(site, message, reason);
  }
  let descriptors: Descriptors | undefined;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    const isArray = Array.isArray(value);
    const matches = kind === 'array'
      ? isArray && prototype === Array.prototype
      : !isArray && (prototype === Object.prototype || prototype === null);
    if (matches) {
      descriptors = Object.getOwnPropertyDescriptors(value);
    }
  } catch {
    return fail(site, '无法读取数据属性');
  }
  if (descriptors === undefined) {
    fail(site, message, reason);
  }
  return descriptors;
}

function dataValue(descriptor: PropertyDescriptor | undefined, site: Site): unknown {
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    fail(site, '必须是可枚举的数据属性');
  }
  return descriptor.value;
}

export function readObject(value: unknown, site: Site): DataObject {
  const descriptors = describe(value, site, 'object');
  const id = Object.hasOwn(descriptors, 'id') && descriptors.id && Object.hasOwn(descriptors.id, 'value')
    ? descriptors.id.value
    : undefined;
  const fieldSite = site.nodeId === undefined && typeof id === 'string' && id.trim() !== ''
    ? { ...site, nodeId: id }
    : site;
  const data: DataObject = Object.create(null);
  for (const key of Reflect.ownKeys(descriptors)) {
    const property = atField(fieldSite, key);
    if (typeof key !== 'string') {
      fail(property, '字段名必须是字符串');
    }
    data[key] = dataValue(descriptors[key], property);
  }
  return data;
}

export function readArray(value: unknown, site: Site): unknown[] {
  const descriptors = describe(value, site, 'array');
  const length: unknown = descriptors.length?.value;
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length >= 2 ** 32) {
    fail(site, '数组长度无效');
  }
  for (const key of Reflect.ownKeys(descriptors)) {
    if (key === 'length') {
      continue;
    }
    if (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length) {
      fail(atField(site, key), '数组只允许索引字段');
    }
  }
  const items: unknown[] = [];
  for (let index = 0; index < length; index++) {
    const itemSite = atIndex(site, index);
    if (!Object.hasOwn(descriptors, index)) {
      fail(itemSite, '数组不能有空位');
    }
    items.push(dataValue(descriptors[index], itemSite));
  }
  return items;
}

export function checkFields(data: DataObject, allowed: readonly string[], site: Site): void {
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) {
      fail(atField(site, key), '未声明的字段');
    }
  }
}

export function readString(value: unknown, site: Site): string {
  if (typeof value !== 'string') {
    fail(site, '必须是字符串', { code: 'validate.string' });
  }
  return value;
}

export function readNonEmptyString(value: unknown, site: Site): string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(site, '必须是非空字符串', { code: 'validate.nonempty-string' });
  }
  return value;
}

const eventIdPattern = /^[A-Za-z][A-Za-z0-9_-]*$/u;

export function readEventId(value: unknown, site: Site): string {
  if (typeof value !== 'string' || !eventIdPattern.test(value)) {
    fail(site, '事件 ID 必须以英文字母开头，且只能包含英文字母、数字、连字符和下划线');
  }
  return value;
}

export function jsonStringBytes(value: string): number {
  let bytes = 0;
  for (const character of JSON.stringify(value)) {
    const codePoint = character.codePointAt(0)!;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}
