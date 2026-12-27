type Capability = 'data' | 'callback' | 'forbidden';
type Receiver = 'Array' | 'String' | 'Number' | 'Boolean';

// 包含锁定 QuickJS 中四类原型的所有自有函数。升级引擎时，新增方法先经过分类再开放。
export const reviewedIntrinsics = {
  Array: {
    '[Symbol(Symbol.iterator)]': 'forbidden',
    at: 'data', concat: 'data', constructor: 'forbidden', copyWithin: 'forbidden', entries: 'forbidden',
    every: 'callback', fill: 'forbidden', filter: 'callback', find: 'callback', findIndex: 'callback',
    findLast: 'callback', findLastIndex: 'callback', flat: 'data', flatMap: 'callback', forEach: 'forbidden',
    includes: 'data', indexOf: 'data', join: 'data', keys: 'forbidden', lastIndexOf: 'data', map: 'callback',
    pop: 'forbidden', push: 'forbidden', reduce: 'callback', reduceRight: 'callback', reverse: 'forbidden',
    shift: 'forbidden', slice: 'data', some: 'callback', sort: 'forbidden', splice: 'forbidden',
    toLocaleString: 'forbidden', toReversed: 'data', toSorted: 'callback', toSpliced: 'data',
    toString: 'forbidden', unshift: 'forbidden', values: 'forbidden', with: 'data',
  },
  String: {
    '[Symbol(Symbol.iterator)]': 'forbidden',
    anchor: 'forbidden', at: 'data', big: 'forbidden', blink: 'forbidden', bold: 'forbidden',
    charAt: 'data', charCodeAt: 'data', codePointAt: 'data', concat: 'data', constructor: 'forbidden',
    endsWith: 'data', fixed: 'forbidden', fontcolor: 'forbidden', fontsize: 'forbidden', includes: 'data',
    indexOf: 'data', isWellFormed: 'data', italics: 'forbidden', lastIndexOf: 'data', link: 'forbidden',
    localeCompare: 'forbidden', match: 'forbidden', matchAll: 'forbidden', normalize: 'data', padEnd: 'data',
    padStart: 'data', repeat: 'data', replace: 'data', replaceAll: 'data', search: 'forbidden', slice: 'data',
    small: 'forbidden', split: 'data', startsWith: 'data', strike: 'forbidden', sub: 'forbidden', substr: 'data',
    substring: 'data', sup: 'forbidden', toLocaleLowerCase: 'forbidden', toLocaleUpperCase: 'forbidden',
    toLowerCase: 'data', toString: 'data', toUpperCase: 'data', toWellFormed: 'data', trim: 'data',
    trimEnd: 'data', trimLeft: 'data', trimRight: 'data', trimStart: 'data', valueOf: 'data',
  },
  Number: {
    constructor: 'forbidden', toExponential: 'data', toFixed: 'data', toLocaleString: 'forbidden',
    toPrecision: 'data', toString: 'data', valueOf: 'data',
  },
  Boolean: { constructor: 'forbidden', toString: 'data', valueOf: 'data' },
} as const satisfies Record<Receiver, Record<string, Capability>>;

const receiverLabels: Record<Receiver, string> = { Array: '数组', String: '字符串', Number: '数值', Boolean: '布尔值' };
const reviewed = (Object.keys(reviewedIntrinsics) as Receiver[]).map(receiver => [receiver, reviewedIntrinsics[receiver]] as const);
const permitted = reviewed.map(([receiver, methods]) => [
  receiver, Object.entries(methods).filter(([, capability]) => capability !== 'forbidden').map(([name]) => name),
] as const);

export const dataMethods: ReadonlySet<string> = new Set(permitted.flatMap(([, names]) => names));
export const callbackMethods: ReadonlySet<string> = new Set(Object.entries(reviewedIntrinsics.Array)
  .filter(([, capability]) => capability === 'callback').map(([name]) => name));

// 同名函数可能只在部分接收者上开放。原型反射与任意函数调用始终拒绝。
export const forbiddenMethods: ReadonlySet<string> = new Set([
  ...reviewed.flatMap(([, methods]) => Object.entries(methods)
    .filter(([name, capability]) => capability === 'forbidden' && !dataMethods.has(name)).map(([name]) => name)),
  'apply', 'bind', 'call', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
]);

export const dataCapabilityText = [
  ...permitted.map(([receiver, names]) => `${receiverLabels[receiver]}支持 ${names.join('、')}。`),
  `${[...callbackMethods].join('、')} 接收纯函数回调。reduce 和 reduceRight 需要初值，toSorted 可省略比较器。`,
  '字符串、数值、布尔方法只接收标量参数。字符串分割和替换使用普通值，不支持正则表达式或替换回调。',
].join('\n');

// 代码在 QuickJS 中先于模型声明运行。捕获审核过的自有函数，分派不查询接收者的同名属性。
export const dataCall = `const $data = (() => {
  const { isArray, prototype: arrayPrototype } = Array;
  const { create, getOwnPropertyDescriptor, getPrototypeOf } = Object;
  const { apply } = Reflect;
  const methods = create(null);
  for (const [type, proto, names] of [${permitted.map(([receiver, names]) =>
    `[${JSON.stringify(receiver.toLowerCase())},${receiver}.prototype,${JSON.stringify(names)}]`).join(',')}]) {
    const entries = methods[type] = create(null);
    for (const name of names) {
      const value = getOwnPropertyDescriptor(proto, name)?.value;
      if (typeof value === "function") entries[name] = value;
    }
  }
  return (value, name, ...args) => {
    const array = isArray(value);
    const type = array ? "array" : typeof value;
    const method = typeof name === "string" && methods[type]?.[name];
    if (!method || (array && getPrototypeOf(value) !== arrayPrototype)) {
      throw new TypeError("此数据类型不支持该原生方法");
    }
    if (!array && args.some(arg => arg != null && typeof arg !== "string" && typeof arg !== "number" && typeof arg !== "boolean")) {
      throw new TypeError("标量方法只允许标量参数");
    }
    return apply(method, value, args);
  };
})();`;
