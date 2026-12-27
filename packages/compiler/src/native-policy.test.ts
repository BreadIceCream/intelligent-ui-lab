import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { expect, it } from 'vitest';
import { auditNative, nativeGlobals } from './native-policy';

const read = (source: string) => parse(source, { sourceType: 'module', plugins: ['jsx'] }).program.body;
const base = { names: new Set(['previous']), setters: new Map([['setCount', 'count']]), check: () => {} };

it('保留一般局部 JavaScript，按真实作用域识别遮蔽和同块赋值', () => {
  const body = read(`
    const Math = { random: () => 3 };
    function calculate(input) {
      let sum = 0;
      const values = [...input];
      for (const [key, value] of values) {
        if (key) sum += value;
      }
      const index = "amount";
      const object = { amount: sum, ...{ extra: 1 } };
      object[index] = Math.random() + object[index];
      const table = new Map(values);
      table.set("sum", object[index]);
      const labels = [...new Set(values.map(([name]) => name))];
      labels.sort().push("sum");
      return JSON.stringify(Object.fromEntries(table));
    }
    const values = calculate(previous);
    const sample = (setCount) => setCount(1);
  `);
  const original = structuredClone(body);
  expect(() => auditNative(body, base)).not.toThrow();
  expect(body).toEqual(original);
  for (const capability of ['Object', 'Map', 'Set', 'JSON']) expect(nativeGlobals.has(capability)).toBe(true);
  for (const capability of ['globalThis', 'Function', 'Promise', 'Date', 'Proxy']) expect(nativeGlobals.has(capability)).toBe(false);
});

it('只允许匹配的状态钩子和事件内的直接 setter 调用', () => {
  const block = read('const [count, setCount] = useState(2); const value = count + 1;');
  const first = block[0];
  if (!t.isVariableDeclaration(first) || !t.isCallExpression(first.declarations[0].init)) throw new Error('缺少状态声明');
  const context = { ...base, hooks: new Set([first.declarations[0].init]) };
  expect(() => auditNative(block, context)).not.toThrow();
  expect(() => auditNative(block, base)).toThrow(/useState/u);
  expect(() => auditNative([...block, ...read('count += 1;')], context)).toThrow(/不能改写/u);
  expect(() => auditNative([...block, ...read('setCount(2);')], context)).toThrow(/setter/u);
  const writes = new Set<string>();
  const names = new Set(['count']);
  auditNative(read('(value) => { const double = value * 2; setCount(double + count); };'), { ...base, names, writes });
  expect([...writes]).toEqual(['count']);
  writes.clear();
  auditNative(read('(setCount) => setCount(3);'), { ...base, writes });
  expect(writes.size).toBe(0);
  expect(() => auditNative(read('() => { setCount(3); unknown(); };'), { ...base, writes })).toThrow();
  expect(writes.size).toBe(0);
});

it.each([
  'const value = setCount;', 'const value = () => setCount(2);',
  'const value = () => setCount(...[2]);', 'const value = () => setCount(1, 2);',
  'const value = () => setCount?.(2);', 'const value = () => new setCount(2);',
  'const value = () => (0, setCount)(2);',
])('拒绝越权 setter 用法 %s', source => {
  const writes = source.includes('=> setCount(2)') ? undefined : new Set<string>();
  expect(() => auditNative(read(source), { ...base, writes })).toThrow(/setter/u);
});

it.each([
  'previous = 2;', 'previous.total++;', 'delete previous.total;',
  '({ quantity: previous } = { quantity: 4 });', 'for (previous of [1]) {}',
  'for (unknown in { a: 1 }) {}', 'Math.PI = 3;', 'let local = 2; [local, previous] = [1, 2];',
])('拒绝写入块外或未知绑定 %s', source => {
  expect(() => auditNative(read(source), base)).toThrow(/不能改写外部/u);
});

it.each([
  ['const value = globalThis;', '已声明的值'],
  ['const value = process.env;', '已声明的值'],
  ['const value = Function("return 1");', '已声明的值'],
  ['const value = fetch("example.invalid");', '已声明的值'],
  ['const value = $iuiState;', '内部变量'],
  ['const $iuiCallback = 1;', '保留的变量名'],
  ['const $event = 1;', '保留的变量名'],
  ['const value = arguments[0];', '内部变量'],
  ['const value = Math["random"]();', 'Math.random'],
  ['const value = Math[`random`]();', 'Math.random'],
  ['const { random } = Math;', 'Math.random'],
  ['const value = ({}).constructor;', '保留字段'],
  ['const value = ({ __proto__: 1 });', '保留字段'],
  ['const [unknown] = []; const { "__proto__": value } = {};', '保留字段'],
  ['Object.setPrototypeOf({}, null);', '保留字段'],
  ['Object.defineProperty({}, "example", {});', '保留字段'],
  ['const value = { get amount() { return 1; } };', '访问器'],
  ['const value = () => this;', '动态界面语法'],
  ['const value = async () => 1;', '同步计算'],
  ['function* task() { yield 1; }', '同步计算'],
  ['const value = import("example");', '动态界面语法'],
  ['import { value } from "example";', '动态界面语法'],
  ['export const value = 1;', '动态界面语法'],
  ['const value = <Text />;', '动态界面语法'],
])('拒绝不允许的句法或能力 %s', (source, message) => {
  expect(() => auditNative(read(source), base)).toThrow(message);
});

it('缺名预检只放行指定 AST 节点的数据读取', () => {
  const program = read('const output = missing;');
  const first = program[0];
  if (!t.isVariableDeclaration(first) || !t.isIdentifier(first.declarations[0].init)) throw new Error('缺少测试用值');
  const auditMissing = new Set([first.declarations[0].init]);
  expect(() => auditNative(program, { ...base, auditMissing })).not.toThrow();
  expect(() => auditNative(read('const output = missing;'), { ...base, auditMissing })).toThrow(/已声明/u);
});

it.each(['missing()', 'missing?.()', 'new missing()', 'missing.member()', '(true && missing)()', 'missing`text`', 'fetch'])
('即使误标缺名也拒绝禁止能力 %s', source => {
  const body = read(`const output = ${source};`);
  const auditMissing = new Set<t.Identifier>();
  for (const statement of body) t.traverseFast(statement, node => { if (t.isIdentifier(node)) auditMissing.add(node); });
  expect(() => auditNative(body, { ...base, auditMissing })).toThrow(/已声明/u);
});

it('仅在审计通过后公布 Babel Program 的顶层绑定', () => {
  const declared = new Set<string>(['retained']);
  auditNative(read(`
    let total = 0;
    for (var index = 0; index < 2; index++) { const step = index; total += step; }
    function calculate(input) { var cached = input; return cached; }
  `), { ...base, declared });
  expect(declared).toEqual(new Set(['retained', 'total', 'index', 'calculate']));
  expect(() => auditNative(read('const unusable = Function("return 1");'), { ...base, declared })).toThrow();
  expect(declared).toEqual(new Set(['retained', 'total', 'index', 'calculate']));
});

it('在建立作用域前把原 AST 节点和深度交给预算检查', () => {
  const body = read('const values = [Math.PI, { label: [1, 2] }];');
  const checked: t.Node[] = [];
  const depth = new Map<t.Node, number>();
  auditNative(body, { ...base, check(node, level) { checked.push(node); depth.set(node, level); } });
  const original: t.Node[] = [];
  t.traverseFast(body[0], node => { original.push(node); });
  expect(checked).toEqual(original);
  expect(checked[0]).toBe(body[0]);
  expect(depth.get(body[0])).toBe(0);
  expect(Math.max(...depth.values())).toBeGreaterThan(3);
});
