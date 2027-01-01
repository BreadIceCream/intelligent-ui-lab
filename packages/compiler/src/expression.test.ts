import { parse, parseExpression } from '@babel/parser';
import { expect, it } from 'vitest';
import { evaluateActionWrite } from '../../runtime/src/event-writes';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { ScriptScope } from './expression';

const click = { type: 'click', nodeId: 'node', eventId: 'event' } as const;
const change = (value: number) => ({ ...click, type: 'change' as const, value });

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
  const control = scope.action(parseExpression(`incoming => {
    setCount(incoming);
    setCount(prev => prev + 1);
    setNote(count + 1);
  }`), 'count');
  expect(control).toMatchObject({ state: 'count', action: { writes: ['count', 'note'], transaction: true } });
  const button = scope.action(parseExpression('() => { setCount(prev => prev + 1); setCount(prev => prev + 1); }'));
  const engine = await createQuickJSEngine();
  try {
    const state = { count: 30, note: 0 };
    await expect(evaluateActionWrite(engine, state, control.action!, control.state, change(35)))
      .resolves.toEqual({ ok: true, nextState: { count: 36, note: 31 } });
    await expect(evaluateActionWrite(engine, state, button.action!, button.state, click))
      .resolves.toEqual({ ok: true, nextState: { count: 32, note: 0 } });
  } finally {
    engine.dispose();
  }
});

it('rejects an invalid intermediate setter value even if a later call would replace it', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2);');
  const { action, state } = scope.action(parseExpression('() => { setCount(1 / 0); setCount(3); }'));
  const engine = await createQuickJSEngine();
  try {
    await expect(evaluateActionWrite(engine, { count: 2 }, action!, state, click))
      .resolves.toMatchObject({ ok: false, phase: 'evaluation' });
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
  'const deep = ' + '!'.repeat(65) + 'false;',
])('rejects unsupported code with its source position %#', source => {
  expect(() => script(new ScriptScope(), source, 7)).toThrow(expect.objectContaining({ stage: 'compile', line: 7 }));
});

it.each(['() => fetch("example.invalid")', '() => { count = 3; }'])(
  'rejects undeclared capabilities and direct assignment to read-only state %#', callback => {
    const scope = new ScriptScope();
    script(scope, 'const [count, setCount] = useState(2); const [note, setNote] = useState(0);');
    expect(() => scope.action(parseExpression(callback), 'count')).toThrow();
  },
);

it.each(['() => { const write = setCount; write(); }', '() => { const write = setCount; write(1, 2); }'])(
  'rejects invalid arguments passed through a setter alias during the transaction: %s', async callback => {
    const scope = new ScriptScope();
    script(scope, 'const [count, setCount] = useState(2);');
    const { action, state } = scope.action(parseExpression(callback), 'count');
    const engine = await createQuickJSEngine();
    try {
      await expect(evaluateActionWrite(engine, { count: 2 }, action!, state, change(7)))
        .resolves.toMatchObject({ ok: false, phase: 'evaluation' });
    } finally { engine.dispose(); }
  },
);

it.each(['v => setNote(v)', 'v => { const write = setNote; write(v); }'])(
  'writes a declared state through an independent display binding: %s', async callback => {
    const scope = new ScriptScope();
    script(scope, 'const [count, setCount] = useState(2); const [note, setNote] = useState(0);');
    const { action, state } = scope.action(parseExpression(callback), 'count');
    const engine = await createQuickJSEngine();
    try {
      await expect(evaluateActionWrite(engine, { count: 2, note: 0 }, action!, state, change(7)))
        .resolves.toEqual({ ok: true, nextState: { count: 2, note: 7 } });
    } finally { engine.dispose(); }
  },
);

it('passes one change value and lets QuickJS handle missing callback arguments and updater defaults', async () => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2);');
  const control = scope.action(parseExpression('(value = 0, extra = 2) => setCount(value + extra)'), 'count');
  const invalid = scope.action(parseExpression('(value, extra) => setCount(value + extra)'), 'count');
  const button = scope.action(parseExpression('() => setCount((previous = 0) => previous + 1)'));
  const engine = await createQuickJSEngine();
  try {
    const state = { count: 2 };
    await expect(evaluateActionWrite(engine, state, control.action!, control.state, change(7)))
      .resolves.toEqual({ ok: true, nextState: { count: 9 } });
    await expect(evaluateActionWrite(engine, state, invalid.action!, invalid.state, change(7)))
      .resolves.toMatchObject({ ok: false, phase: 'evaluation' });
    await expect(evaluateActionWrite(engine, state, button.action!, button.state, click))
      .resolves.toEqual({ ok: true, nextState: { count: 3 } });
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
    await expect(evaluateActionWrite(engine, initial, edit, 'items', click)).resolves.toEqual({ ok: true, nextState: {
      items: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }],
    } });
    await expect(evaluateActionWrite(engine, initial, drift, 'items', click))
      .resolves.toMatchObject({ ok: false, phase: 'evaluation' });
    await expect(evaluateActionWrite(engine, initial, invalid, 'items', click))
      .resolves.toMatchObject({ ok: false, phase: 'evaluation' });
  } finally {
    engine.dispose();
  }
});
