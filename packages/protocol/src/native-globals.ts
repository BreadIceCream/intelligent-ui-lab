// 原生程序可引用的数据、解析与错误内建。编译器和客体运行时共享此清单。
export const nativeGlobalNames = Object.freeze([
  'Array', 'BigInt', 'Boolean', 'Error', 'Infinity', 'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object',
  'RangeError', 'ReferenceError', 'RegExp', 'Set', 'String', 'SyntaxError', 'TypeError', 'URIError',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'isFinite', 'isNaN', 'formatNumber', 'parseFloat', 'parseInt', 'undefined',
] as const);
