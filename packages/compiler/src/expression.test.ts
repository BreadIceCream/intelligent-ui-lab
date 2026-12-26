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

it('keeps statements when no outputs are requested', () => {
  const scope = new ScriptScope();
  script(scope, 'const [s1, setS1] = useState(20);');
  script(scope, 'const fahrenheit = s1 * 1.8 + 32;');
  const source = scope.source(new Map());
  expect(source).toContain(' * 1.8');
  expect(source.endsWith('return {};')).toBe(true);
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
  'let result = 2;',
  'import something from "other";',
  'const value = fetch("example.invalid");',
  'const value = globalThis;',
  'const value = Math.random();',
  'const value = ({ n: 1 }).constructor;',
  'const key = "n"; const value = ({ n: 1 })[key];',
  'const value = [1].map((n) => n + 1).sort();',
  'const [value, setValue] = useState([]);',
  'const [$event, setEvent] = useState(1);',
  'const [value, setValue] = useState(1); const invalid = setValue(2);',
  'const outer = 1; function f() { const first = outer; const outer = 2; return first; }',
  'const deep = ' + '!'.repeat(65) + 'false;',
])('rejects unsupported code with its source position %#', source => {
  expect(() => script(new ScriptScope(), source, 7)).toThrow(expect.objectContaining({ stage: 'compile', line: 7 }));
});

it.each(['v => setNote(v)', '() => fetch("example.invalid")', '() => { count = 3; }'])
('rejects unbound and unsupported event updates %#', callback => {
  const scope = new ScriptScope();
  script(scope, 'const [count, setCount] = useState(2); const [note, setNote] = useState(0);');
  expect(() => scope.action(parseExpression(callback), 'count')).toThrow();
});
