import { expect, it } from 'vitest';
import { cartSource, proseSource, temperatureParts } from '../../../fixtures/source';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileItems, parse } from './program';

const live = (...lines: string[]) => ['```js live', ...lines, '```'].join('\n');

type TestEvent = { binding: number } & ({ type: 'click' } | { type: 'change'; value: number });

async function runProgram(source: string, events: TestEvent[] = []) {
  const program = compileItems(parse(source, true), 'native');
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    const outcomes = [await controller.apply(program)];
    const snapshots = [controller.getSnapshot()];
    for (const { binding, ...event } of events) {
      const { nodeId, eventId } = program.bindings[binding];
      outcomes.push(await controller.dispatch({ ...event, nodeId, eventId }, program.version));
      snapshots.push(controller.getSnapshot());
    }
    return { outcomes, snapshots };
  } finally {
    controller.dispose();
  }
}

it('compiles the same parsed blocks repeatedly without changing them', () => {
  const items = parse(cartSource, true);
  const original = structuredClone(items);
  const first = compileItems(items, 'native');
  expect(compileItems(items, 'native')).toEqual(first);
  expect(items).toEqual(original);
});

it('preserves initial and updated scalar values for a slider and a multi-setter button', async () => {
  const temp = await runProgram(temperatureParts.join(''), [{ binding: 0, type: 'change', value: 30 }]);
  expect(temp.snapshots.map(snapshot => snapshot.outputs.fahrenheit)).toEqual([68, 86]);

  const cart = await runProgram(cartSource, [
    { binding: 0, type: 'change', value: 4 },
    { binding: 1, type: 'click' },
    { binding: 0, type: 'change', value: 100 },
    { binding: 1, type: 'click' },
  ]);
  expect(cart.outcomes.map(outcome => outcome.status)).toEqual(['committed', 'committed', 'committed', 'committed', 'rejected']);
  expect(cart.snapshots.map(snapshot => snapshot.outputs.total)).toEqual([30, 60, 75, 1500, 1500]);
  expect(cart.snapshots[2].state).toEqual({ count: 5, changed: true });
});

it('preserves markdown and executable-looking fenced examples', async () => {
  const { snapshots } = await runProgram(proseSource);
  expect(snapshots[0].tree?.children?.[0]).toMatchObject({ type: 'Markdown', props: { content: proseSource } });
  expect(snapshots[0].state).toEqual({});
});

it('updates collections produced by loops, Map, Set, sorting, and native operator precedence', async () => {
  const source = [
    live(
      'const [min, setMin] = useState(0);',
      'const inventory = [["桃", 15], ["苹果", 3], ["梨", 8], ["梨", 9]];',
      'const { rows, total } = summarize(inventory, min);',
      'function row([name, stock]) { const text = `${stock} 箱`; return [name, text]; }',
      'function summarize(entries, minimum) {',
      '  const seen = new Set();',
      '  const eligible = new Map();',
      '  let total = 0;',
      '  for (const [name, stock] of entries) {',
      '    if (stock < minimum || seen.has(name)) continue;',
      '    seen.add(name);',
      '    eligible.set(name, stock);',
      '    total += stock;',
      '  }',
      '  return { rows: [...eligible].sort(([, a], [, b]) => a - b).map(row), total };',
      '}',
      'const record = { total };',
      'const metric = ({ total }) => ((null ?? total) || 1) + (-2) ** 2;',
      'const answer = metric(record);',
    ),
    '<Slider label="门槛" min={0} max={15} value={min} onChange={setMin} />',
    '<Table caption="库存" columns={["水果", "库存"]} rows={rows} />',
    '<Value value={answer} />',
  ].join('\n');
  const { snapshots } = await runProgram(source, [{ binding: 0, type: 'change', value: 8 }]);
  expect(snapshots.map(snapshot => snapshot.outputs)).toEqual([
    { answer: 30, rows: [['苹果', '3 箱'], ['梨', '8 箱'], ['桃', '15 箱']] },
    { answer: 27, rows: [['梨', '8 箱'], ['桃', '15 箱']] },
  ]);
});

it.each([
  'const value = [1,, globalThis];',
  'const value = [globalThis,, 1];',
  'const value = [1].map(window);',
])('audits every referenced capability, including within native collection syntax: %s', statement => {
  expect(() => compileItems(parse(live(statement), true), 'invalid')).toThrow(expect.objectContaining({
    stage: 'compile', line: 2, column: expect.any(Number),
  }));
});

it('keeps setter aliases in native collections callable only during an event', async () => {
  const declarations = 'const [n, setN] = useState(1); const callbacks = [setN];';
  const accepted = await runProgram([
    live(declarations), '<Button onClick={() => callbacks[0](4)}>写入</Button>', '<Value value={n} />',
  ].join('\n'), [{ type: 'click', binding: 0 }]);
  expect(accepted.outcomes).toEqual([{ status: 'committed' }, { status: 'committed' }]);
  expect(accepted.snapshots[1]).toMatchObject({ eventCount: 1, state: { n: 4 } });
  for (const call of ['setN(0)', 'callbacks[0](0)']) {
    const rejected = await runProgram(live(declarations, 'const value = ' + call + ';'));
    expect(rejected.outcomes[0]).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
    expect(rejected.snapshots[0]).toMatchObject({ version: 0, eventCount: 0, tree: null, state: {} });
  }
});

it('evaluates ordinary inherited fields, computed access and sparse arrays natively', async () => {
  const { outcomes, snapshots } = await runProgram([
    live(
      'const key = "x";',
      'const fields = { [key]: 1, ...{ y: 2 }, x: 3 };',
      'const [first, second = 8] = [1, , ...[3]];',
      'const label = `${fields[key]}:${fields.y}:${first}:${second}:${({}).toString()}`;',
    ),
    '<Text content={label} />',
  ].join('\n'));
  expect(outcomes[0]).toEqual({ status: 'committed' });
  expect(snapshots[0].outputs).toEqual({ label: '3:2:1:8:[object Object]' });
});

it.each([
  'const value = ({ x: 1 }).map(item => item)[0];',
  'const outer = 1; function f() { const local = outer; const outer = 2; return local; } const value = f();',
  'const [value] = [value];',
])('lets QuickJS reject invalid receivers and temporal dead-zone reads: %s', async statement => {
  const { outcomes } = await runProgram([live(statement), '<Value value={value} />'].join('\n'));
  expect(outcomes[0]).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
});

it('rejects an invalid intermediate setter result without publishing any writes', async () => {
  const source = [
    live('const [count, setCount] = useState(2);', 'const [changed, setChanged] = useState(false);'),
    '<Button onClick={() => { setChanged(true); setCount(1 / 0); setCount(3); }}>变化</Button>',
    '<Value value={count} />',
  ].join('\n');
  const { outcomes, snapshots } = await runProgram(source, [{ binding: 0, type: 'click' }]);
  expect(outcomes[1]).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
  expect(snapshots[1].state).toEqual({ count: 2, changed: false });
  expect(snapshots[1].stateRevision).toBe(snapshots[0].stateRevision);
  expect(snapshots[1].tree).toEqual(snapshots[0].tree);
});
