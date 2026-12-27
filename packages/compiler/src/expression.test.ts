import { parse, parseExpression } from '@babel/parser';
import { expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { ScriptScope } from './expression';

function script(scope: ScriptScope, source: string, startLine = 1) {
  scope.add(parse(source, { startLine, sourceType: 'module' }).program.body);
}

it('computes with local functions, arrays, own fields, Math, and templates in QuickJS', async () => {
  const scope = new ScriptScope();
  script(scope, [
    'const [limit, setLimit] = useState(2);',
    'const rows = [{ points: 2, included: true }, { points: 9, included: false }, { points: 4, included: true }];',
    'const points = row => row.points;',
    'function total(active) {',
    '  const scores = rows.filter(row => row.included).map(points);',
    '  if (active) return scores.reduce((sum, score) => sum + score, 0);',
    '  return 0;',
    '}',
    'const count = Math.min(total(limit > 1), 10);',
    'const label = `总计：${count} / ${rows.length}`;',
  ].join('\n'));
  expect([...scope.states]).toEqual([['limit', 2]]);
  const outputs = new Map([
    ['count', scope.expression(parseExpression('count'))],
    ['label', scope.expression(parseExpression('label'))],
    ['first', scope.expression(parseExpression('rows[0]["points"]'))],
  ]);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(outputs), { limit: 2 }, [...outputs.keys()]))
      .resolves.toEqual({ count: 6, label: '总计：6 / 3', first: 2 });
    await expect(engine.evaluate(scope.source(outputs), { limit: 1 }, [...outputs.keys()]))
      .resolves.toEqual({ count: 0, label: '总计：0 / 3', first: 2 });
  } finally {
    engine.dispose();
  }
});

it('executes statements even when no outputs are requested', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [s1, setS1] = useState(20);');
  script(scope, 'const fahrenheit = s1 * 1.8 + 32;');
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(new Map()), { s1: 20 }, [])).resolves.toEqual({});
    script(scope, 'const invalid = null.field;');
    await expect(engine.evaluate(scope.source(new Map()), { s1: 20 }, [])).rejects.toThrow();
  } finally {
    engine.dispose();
  }
});

it('binds shallow object and array parameters in function-local scopes', async () => {
  const scope = new ScriptScope();
  script(scope, [
    'const stock = 1;',
    'function item({ "fruit-name": name, stock }, [, unit]) { return `${name}: ${stock} ${unit}`; }',
    'const fruit = { "fruit-name": "梨", stock: 8 };',
    'const format = ({ stock: quantity }) => quantity + stock;',
    'const inherited = ({ toString }) => typeof toString;',
  ].join('\n'));
  const outputs = new Map([
    ['label', scope.expression(parseExpression('item(fruit, [0, "箱"])'))],
    ['total', scope.expression(parseExpression('[fruit].map(format).reduce((a, b) => a + b, 0)'))],
    ['missing', scope.expression(parseExpression('item({}, [0, "箱"])'))],
    ['inherited', scope.expression(parseExpression('inherited({})'))],
  ]);
  expect(() => scope.expression(parseExpression('quantity'))).toThrow();
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(outputs), {}, [...outputs.keys()]))
      .resolves.toEqual({ label: '梨: 8 箱', total: 9, missing: 'undefined: undefined 箱', inherited: 'function' });
    const bad = new Map([['bad', scope.expression(parseExpression('item(fruit, { 1: "箱" })'))]]);
    await expect(engine.evaluate(scope.source(bad), {}, [...bad.keys()])).rejects.toThrow();
  } finally {
    engine.dispose();
  }
});

it('runs nested parameters, rest values, defaults, and computed keys in QuickJS', async () => {
  const scope = new ScriptScope();
  script(scope, [
    'const key = "weight";',
    'const format = ({ nested: [first = 2, ...rest], [key]: weight = 3, ...info }, ...units) =>',
    '  `${first + rest.length + weight}:${info.label}:${units.join("/")}`;',
    'const label = format({ nested: [, 4, 5], label: "货物" }, "箱", "袋");',
  ].join('\n'));
  const outputs = new Map([['label', scope.expression(parseExpression('label'))]]);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(outputs), {}, ['label'])).resolves.toEqual({ label: '7:货物:箱/袋' });
  } finally {
    engine.dispose();
  }
});

it.each(['({ constructor: name }) => name', '({ "__proto__": proto }) => proto'])(
  'rejects reserved parameter fields in %s at their source position', functionCode => {
    expect(() => script(new ScriptScope(), `const format = ${functionCode};`, 7))
      .toThrow(expect.objectContaining({ stage: 'compile', line: 7, column: expect.any(Number) }));
  },
);

it('runs native conversions and keeps shadowing lexical', async () => {
  const scope = new ScriptScope();
  script(scope, 'function format(value) { const String = n => n + "元"; return String(value); }');
  const outputs = new Map([
    ['scalar', scope.expression(parseExpression('String(false)'))],
    ['formatted', scope.expression(parseExpression('format(3)'))],
    ['object', scope.expression(parseExpression('String({ n: 1 })'))],
    ['spread', scope.expression(parseExpression('String(...[1])'))],
    ['extra', scope.expression(parseExpression('String(1, 2)'))],
    ['number', scope.expression(parseExpression('Number("8")'))],
  ]);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(scope.source(outputs), {}, [...outputs.keys()]))
      .resolves.toEqual({ scalar: 'false', formatted: '3元', object: '[object Object]', spread: '1', extra: '1', number: 8 });
  } finally {
    engine.dispose();
  }
});

it('compiles direct setters and calculates atomic writes from current values and a control event', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2); const [note, setNote] = useState(0);');
  expect(scope.action(parseExpression('setCount'), 'count')).toEqual({ state: 'count' });
  expect(() => scope.action(parseExpression('setCount'), 'note')).toThrow(/对应控件/);
  const control = scope.action(parseExpression(`incoming => {
    setCount(incoming);
    setCount(prev => prev + 1);
    setNote(count + 1);
  }`), 'count');
  expect(control).toMatchObject({ state: 'count', action: { writes: ['count', 'note'] } });
  const button = scope.action(parseExpression('() => { setCount(prev => prev + 1); setCount(prev => prev + 1); }'));
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(control.action!.source, { count: 30, note: 0, $event: 35 }, control.action!.writes))
      .resolves.toEqual({ count: 36, note: 31 });
    await expect(engine.evaluate(button.action!.source, { count: 30, note: 0 }, button.action!.writes))
      .resolves.toEqual({ count: 32 });
  } finally {
    engine.dispose();
  }
});

it('rejects an invalid intermediate setter value even if a later call would replace it', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2);');
  const { action } = scope.action(parseExpression('() => { setCount(1 / 0); setCount(3); }'));
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(action!.source, { count: 2 }, action!.writes)).rejects.toThrow();
  } finally {
    engine.dispose();
  }
});

it.each([
  'import something from "other";',
  'const value = import("other");',
  'const value = fetch("example.invalid");',
  'const value = globalThis;',
  'const value = eval("1");',
  'const value = Function("return 1");',
  'const value = Math.random();',
  'const value = ({ n: 1 }).constructor;',
  'const value = { __proto__: null };',
  'const [value, setValue] = useState([null]);',
  'const [value, setValue] = useState([, 1]);',
  'const [value, setValue] = useState({ field: Infinity });',
  'const [value, setValue] = useState({ ["field"]: 1 });',
  'const [value, setValue] = useState({ constructor: 1 });',
  'const [$event, setEvent] = useState(1);',
  'const [value, setValue] = useState(1); const invalid = setValue(2);',
  'const deep = ' + '!'.repeat(65) + 'false;',
])('rejects unsupported code with its source position %#', source => {
  expect(() => script(new ScriptScope(), source, 7)).toThrow(expect.objectContaining({ stage: 'compile', line: 7 }));
});

it.each([
  'v => setNote(v)', '() => fetch("example.invalid")', '() => { count = 3; }',
  '() => setCount()', '() => setCount(1, 2)', '() => { const write = setCount; write(3); }',
])
('rejects unbound and unsupported event updates %#', callback => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2); const [note, setNote] = useState(0);');
  expect(() => scope.action(parseExpression(callback), 'count')).toThrow();
});

it('constrains the event arity and lets QuickJS handle updater parameter defaults', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2);');
  expect(() => scope.action(parseExpression('(value, extra) => setCount(value + extra)'), 'count')).toThrow();
  const control = scope.action(parseExpression('(value = 0) => setCount(value)'), 'count');
  const button = scope.action(parseExpression('() => setCount((previous = 0) => previous + 1)'));
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(control.action!.source, { count: 2, $event: 7 }, control.action!.writes))
      .resolves.toEqual({ count: 7 });
    await expect(engine.evaluate(button.action!.source, { count: 2 }, button.action!.writes))
      .resolves.toEqual({ count: 3 });
  } finally {
    engine.dispose();
  }
});

it('updates structured state and rejects incompatible or invalid intermediate data', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [items, setItems] = useState([{ id: "a", name: "甲" }]);');
  const edit = scope.action(parseExpression('() => setItems(prev => [...prev, { id: "b", name: "乙" }])')).action!;
  const drift = scope.action(parseExpression('() => { setItems({}); setItems([]); }')).action!;
  const invalid = scope.action(parseExpression('() => { setItems([{ name: null }]); setItems([]); }')).action!;
  const engine = await createQuickJSEngine();
  try {
    const initial = Object.fromEntries(scope.states);
    await expect(engine.evaluate(edit.source, initial, edit.writes, { items: 'data' })).resolves.toEqual({
      items: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }],
    });
    await expect(engine.evaluate(drift.source, initial, drift.writes, { items: 'data' })).rejects.toThrow();
    await expect(engine.evaluate(invalid.source, initial, invalid.writes, { items: 'data' })).rejects.toThrow();
  } finally {
    engine.dispose();
  }
});
