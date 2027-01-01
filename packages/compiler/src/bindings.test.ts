import { parse, parseExpression } from '@babel/parser';
import { expect, it } from 'vitest';
import { evaluateActionWrite } from '../../runtime/src/event-writes';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { ScriptScope } from './expression';
import { makeModelRecord, SourceCompiler } from './index';

const add = (scope: ScriptScope, source: string) => scope.add(parse(source, { sourceType: 'module' }).program.body);

it('把参数、局部和顶层解构绑定连接到同一个状态', async () => {
  const scope = new ScriptScope();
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
  expect(() => scope.expression(parseExpression('total'))).toThrow();
  const action = scope.action(parseExpression('() => { const { next } = { next: scale + 2 }; setScale(next); }'));
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(source, { scale: 2 }, ['summary'])).resolves.toEqual({ summary: '梨: 8 箱' });
    const written = await evaluateActionWrite(engine, { scale: 2 }, action.action!, action.state,
      { type: 'click', nodeId: 'node', eventId: 'event' });
    expect(written).toEqual({ ok: true, nextState: { scale: 4 } });
    if (!written.ok) throw new Error(written.diagnostic.message);
    await expect(engine.evaluate(source, written.nextState, ['summary'])).resolves.toEqual({ summary: '梨: 12 箱' });
  } finally {
    engine.dispose();
  }
});

it('对同一数据模式的所有字段复用一次初始化求值', async () => {
  const scope = new ScriptScope();
  add(scope, `
function summarize() {
  let calls = 0;
  function data() { calls++; return { first: calls, nested: [calls + 1, 8] }; }
  const { first, nested: [second, ...rest], missing = 4 } = data();
  return [first, second, ...rest, missing, calls].join(',');
}
const summary = summarize();`);
  const outputs = new Map([['summary', scope.expression(parseExpression('summary'))]]);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(outputs), {}, ['summary'])).resolves.toEqual({ summary: '1,2,8,4,1' });
  } finally {
    engine.dispose();
  }
});

it.each([
  'const { constructor: data } = {};',
  'const { "__proto__": data } = {};',
  'const { label: useState } = { label: 1 };',
  'const [quantity] = useState(2);',
  'const { quantity } = useState(2);',
  'const [quantity, setQuantity] = useState({ value: null });',
  'function f() { const [quantity, setQuantity] = useState(2); return quantity; }',
])('拒绝越权字段和非法状态绑定 %s', source => {
  expect(() => add(new ScriptScope(), source)).toThrow(expect.objectContaining({ stage: 'compile', line: 1 }));
});

it('遵循原生解构的迭代器和缺省值规则', async () => {
  const engine = await createQuickJSEngine();
  try {
    for (const script of [
      'const [value] = { 0: 1 };', 'const {} = null;',
    ]) {
      const scope = new ScriptScope();
      add(scope, script);
      await expect(engine.evaluate(scope.source(new Map()), {}, [])).rejects.toThrow();
    }
    const scope = new ScriptScope();
    add(scope, 'const [letter] = "梨"; const [, missing = 3] = [1]; const { toString: inherited } = {};');
    const outputs = new Map([
      ['letter', scope.expression(parseExpression('letter'))],
      ['missing', scope.expression(parseExpression('missing'))],
      ['inherited', scope.expression(parseExpression('typeof inherited'))],
    ]);
    await expect(engine.evaluate(scope.source(outputs), {}, [...outputs.keys()]))
      .resolves.toEqual({ letter: '梨', missing: 3, inherited: 'function' });
  } finally {
    engine.dispose();
  }
});

it('限制大型数组的计算语法节点总数', () => {
  const scope = new ScriptScope();
  expect(() => add(scope, `const values = [${Array<string>(8200).fill('0').join(',')}];`))
    .toThrow(expect.objectContaining({ stage: 'compile', message: '计算语法最多允许 8192 个节点' }));
});

it('区分原表达式必保留的依赖与可补入的只读标量名，不提供 setter 和初始值', () => {
  const compiler = new SourceCompiler('repair-binding', { protocol: 'cfg', recover: true });
  compiler.append([
    '@@js', 'const [scale, setScale] = useState(271828);',
    'const [other, volume] = [1, 2], { rate } = { rate: 3 };', '@@end',
    '@@js', 'const charge = volume * rate + ;', '@@end',
    '@@js', 'const forbidden = scale * setScale + ;', '@@end', '',
  ].join('\n'));
  const targets = compiler.repairTargets(false);
  expect(targets).toHaveLength(1);
  const [target] = targets;
  expect(target.input).toMatchObject({
    source: 'volume * rate +', required: ['volume', 'rate'], available: ['volume', 'rate', 'scale'],
  });
  expect(JSON.stringify(target.input)).not.toMatch(/setScale|useState|271828|other/);
  expect(makeModelRecord(target, 'volume * rate + scale', 'cfg')).toBeDefined();
  expect(makeModelRecord(target, 'volume * scale + rate', 'cfg')).toBeUndefined();
  expect(makeModelRecord(target, 'volume * rate + setScale', 'cfg')).toBeUndefined();
});
