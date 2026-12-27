import { expect, it } from 'vitest';
import { cartSource, proseSource, temperatureParts } from '../../../fixtures/source';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { CompileError } from './diagnostic';
import type { ExpressionCompiler } from './expression';
import { compileItems, parse } from './program';

const compilers = ['legacy', 'babel'] as const;
const live = (...lines: string[]) => ['```js live', ...lines, '```'].join('\n');

function comparePrograms(source: string) {
  const items = parse(source, true);
  const original = structuredClone(items);
  const programs = compilers.map(compiler => compileItems(items, 'parity', compiler));
  expect(items).toEqual(original);
  expect(compileItems(items, 'parity', 'babel')).toEqual(programs[1]);
  const shape = programs.map(({ source: _source, bindings, ...program }) => ({
    ...program,
    bindings: bindings.map(({ action, ...binding }) => ({ ...binding, writes: action?.writes })),
  }));
  expect(shape[0]).toEqual(shape[1]);
  return programs;
}

type TestEvent = { binding: number } & ({ type: 'click' } | { type: 'change'; value: number });

async function compareRuntime(source: string, events: TestEvent[] = []) {
  const programs = comparePrograms(source);
  const traces = [];
  for (const program of programs) {
    const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
    try {
      const outcomes = [await controller.apply(program)];
      const snapshot = () => {
        const { program: _program, ...view } = controller.getSnapshot();
        return view;
      };
      const snapshots = [snapshot()];
      for (const { binding, ...event } of events) {
        const { nodeId, eventId } = program.bindings[binding];
        outcomes.push(await controller.dispatch({ ...event, nodeId, eventId }, program.version));
        snapshots.push(snapshot());
      }
      traces.push({ outcomes, snapshots });
    } finally {
      controller.dispose();
    }
  }
  expect(traces[0]).toEqual(traces[1]);
  return traces[1];
}

it('preserves initial and updated scalar values for a slider and a multi-setter button', async () => {
  const temp = await compareRuntime(temperatureParts.join(''), [{ binding: 0, type: 'change', value: 30 }]);
  expect(temp.snapshots.map(snapshot => snapshot.outputs.fahrenheit)).toEqual([68, 86]);

  const cart = await compareRuntime(cartSource, [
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
  const { snapshots } = await compareRuntime(proseSource);
  expect(snapshots[0].tree?.children?.[0]).toMatchObject({ type: 'Markdown', props: { content: proseSource } });
  expect(snapshots[0].state).toEqual({});
});

it('preserves collection values, shallow bindings and JavaScript operator precedence', async () => {
  const source = [
    live(
      'const [min, setMin] = useState(0);',
      'const inventory = [["苹果", 3], ["梨", 8], ["桃", 15]];',
      'const eligible = inventory.filter(([, stock]) => stock >= min);',
      'function row([name, stock]) { const text = `${stock} 箱`; return [name, text]; }',
      'const rows = eligible.map(row);',
      'const total = eligible.reduce((sum, [, stock]) => sum + stock, 0);',
      'const record = { total };',
      'const metric = ({ total }) => ((null ?? total) || 1) + (-2) ** 2;',
      'const answer = metric(record);',
    ),
    '<Slider label="门槛" min={0} max={15} value={min} onChange={setMin} />',
    '<Table caption="库存" columns={["水果", "库存"]} rows={rows} />',
    '<Value value={answer} />',
  ].join('\n');
  const { snapshots } = await compareRuntime(source, [{ binding: 0, type: 'change', value: 8 }]);
  expect(snapshots.map(snapshot => snapshot.outputs)).toEqual([
    { answer: 30, rows: [['苹果', '3 箱'], ['梨', '8 箱'], ['桃', '15 箱']] },
    { answer: 27, rows: [['梨', '8 箱'], ['桃', '15 箱']] },
  ]);
});

it.each([
  ['const value = globalThis;', '该引用必须是已声明的值'],
  ['const value = Math.random();', '调用仅支持'],
  ['const value = ({}).constructor;', '禁止读取或声明保留字段'],
  ['const key = "x"; const value = ({ x: 1 })[key];', '只允许静态字段名'],
  ['const value = [1].map(String);', '数组回调需要同步箭头函数或已声明的纯函数'],
  ['const value = [1, ...[2]];', '数组不能使用展开操作'],
  ['const value = [1,, globalThis];', '数组不能含空项'],
  ['const value = [globalThis,, 1];', '该引用必须是已声明的值'],
  ['const outer = 1; function f() { const local = outer; const outer = 2; return local; }', '该引用必须是已声明的值'],
  ['const [n, setN] = useState(1); const value = setN(0);', '调用仅支持'],
  [`const value = ${'!'.repeat(65)}true;`, '最多允许 64 层'],
])('rejects the same expression and reports the same diagnostic for %s', (statement, message) => {
  const items = parse(live(statement), true);
  function diagnostic(compiler: ExpressionCompiler) {
    try {
      compileItems(items, 'invalid', compiler);
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      return { stage: error.stage, line: error.line, column: error.column, message: error.message };
    }
    throw new Error('表达式意外通过校验');
  }
  const legacy = diagnostic('legacy');
  expect(legacy).toMatchObject({ stage: 'compile', line: 2, message: expect.stringContaining(message) });
  expect(diagnostic('babel')).toEqual(legacy);
});

it.each(['({}).toString', '[1].map(({ toString }) => 1)[0]', '({ x: 1 }).map(value => value)[0]'])(
  'rejects unowned fields and non-array receivers at runtime for %s',
  async expression => {
    const { outcomes } = await compareRuntime([live(`const value = ${expression};`), '<Value value={value} />'].join('\n'));
    expect(outcomes[0]).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
  },
);

it('rejects an invalid intermediate setter result without publishing any writes', async () => {
  const source = [
    live('const [count, setCount] = useState(2);', 'const [changed, setChanged] = useState(false);'),
    '<Button onClick={() => { setChanged(true); setCount(1 / 0); setCount(3); }}>变化</Button>',
    '<Value value={count} />',
  ].join('\n');
  const { outcomes, snapshots } = await compareRuntime(source, [{ binding: 0, type: 'click' }]);
  expect(outcomes[1]).toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
  expect(snapshots[1].state).toEqual({ count: 2, changed: false });
  expect(snapshots[1].stateRevision).toBe(snapshots[0].stateRevision);
  expect(snapshots[1].tree).toEqual(snapshots[0].tree);
});
