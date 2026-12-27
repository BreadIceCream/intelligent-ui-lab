import { parse, parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { ScriptScope } from './expression';
import { SourceCompiler } from './index';

const add = (scope: ScriptScope, source: string) => scope.add(parse(source, { sourceType: 'module' }).program.body);

it.each(['legacy', 'babel'] as const)('低层编译器 %s 统一处理参数、局部和顶层浅层绑定', async compiler => {
  const scope = new ScriptScope(compiler);
  add(scope, `
const [scale, setScale] = useState(2);
const [name, , stock] = ["梨", 0, scale + 1], { "unit-label": unit } = { "unit-label": "箱" };
function summarize([fruit, count, unit], { delta }) {
  const [, amount] = [0, count + delta], { total, message: label } = { total: amount + scale, message: fruit };
  return \`\${label}: \${total} \${unit}\`;
}
const summary = summarize([name, stock, unit], { delta: 3 });`);
  const expression = scope.expression(parseExpression('summary'));
  const source = scope.source(new Map([['summary', expression]]));
  expect(Object.fromEntries(scope.states)).toEqual({ scale: 2 });
  expect(() => scope.expression(parseExpression('total'))).toThrow('该引用必须是已声明的值');
  const action = scope.action(parseExpression('() => { const { next } = { next: scale + 2 }; setScale(next); }'));
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(source, { scale: 2 }, ['summary'])).resolves.toEqual({ summary: '梨: 8 箱' });
    await expect(engine.evaluate(action.action!.source, { scale: 2 }, ['scale'])).resolves.toEqual({ scale: 4 });
    await expect(engine.evaluate(source, { scale: 4 }, ['summary'])).resolves.toEqual({ summary: '梨: 12 箱' });
  } finally {
    engine.dispose();
  }
});

it('对同一数据模式的所有字段复用一次初始化求值', () => {
  const scope = new ScriptScope();
  add(scope, 'function data() { return { first: 1, second: 2 }; } const { first, second } = data();');
  const result = parse(scope.source(new Map()), { allowReturnOutsideFunction: true });
  const values = result.program.body.flatMap(statement => t.isVariableDeclaration(statement)
    ? statement.declarations.map(declaration => declaration.init) : []);
  const calls = values.filter(value => t.isCallExpression(value) && !t.isIdentifier(value.callee, { name: '$read' }));
  expect(calls).toHaveLength(1);
  expect(values.filter(value => t.isCallExpression(value) && t.isIdentifier(value.callee, { name: '$read' }))).toHaveLength(2);
});

it.each([
  ['const [quantity] = [quantity];', '该引用必须是已声明的值'],
  ['const item = 1; function f() { const [before] = [item]; const { item } = { item: 2 }; return before; }', '该引用必须是已声明的值'],
  ['const [head, ...rest] = [1, 2];', 'const 解构只允许绑定简单标识符'],
  ['const [head = 1] = [2];', 'const 解构只允许绑定简单标识符'],
  ['const [[head]] = [[1]];', 'const 解构只允许绑定简单标识符'],
  ['const { first: { value } } = { first: { value: 1 } };', 'const 解构只允许绑定简单标识符'],
  ['const { ...data } = { value: 1 };', '对象 const 解构只允许静态字段'],
  ['const key = "value"; const { [key]: name } = { value: 1 };', '对象 const 解构只允许静态字段'],
  ['const { constructor: data } = {};', '禁止读取或声明保留字段'],
  ['const { "__proto__": data } = {};', '禁止读取或声明保留字段'],
  ['const { label: useState } = { label: 1 };', '不能使用保留的变量名'],
  ['const [quantity] = useState(2);', '状态声明需要'],
  ['const { quantity } = useState(2);', '状态声明需要'],
  ['const [quantity, setQuantity] = useState({});', '状态初值需要'],
  ['function f() { const [quantity, setQuantity] = useState(2); return quantity; }', '状态声明只允许在计算块顶层'],
])('拒绝越界绑定 %s', (source, message) => {
  expect(() => add(new ScriptScope(), source)).toThrow(message);
});

it('运行时仍要求数组接收者和自身字段，空对象模式也检查 null', async () => {
  const engine = await createQuickJSEngine();
  try {
    for (const script of [
      'const [value] = { 0: 1 };', 'const { toString } = {};', 'const [, value] = [1];', 'const {} = null;',
    ]) {
      const scope = new ScriptScope();
      add(scope, script);
      await expect(engine.evaluate(scope.source(new Map()), {}, [])).rejects.toThrow();
    }
  } finally {
    engine.dispose();
  }
});

it('数组模式的跳项计入计算预算', () => {
  const scope = new ScriptScope();
  expect(() => add(scope, `const [${','.repeat(8200)} value] = [0];`))
    .toThrow(expect.objectContaining({ stage: 'compile', message: '计算语法最多允许 8192 个节点' }));
});

it('模型修复目标辨识数据绑定，并且只提供相关的值名', () => {
  const compiler = new SourceCompiler('repair-binding', { protocol: 'cfg', recover: true });
  compiler.append([
    '@@js', 'const [scale, setScale] = useState(2);',
    'const [other, volume] = [1, 2], { rate } = { rate: 3 };', '@@end',
    '@@js', 'const charge = volume * rate + ;', '@@end',
    '@@js', 'const forbidden = scale * setScale + ;', '@@end', '',
  ].join('\n'));
  expect(compiler.repairTargets(false).map(target => target.input)).toEqual([
    expect.objectContaining({ source: 'volume * rate +', available: ['volume', 'rate'], required: ['volume', 'rate'] }),
  ]);
});
