import { validateProgram } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

const live = (...lines: string[]) => ['```js live', ...lines, '```'].join('\n');

it('filters the original FILTER inventory program at thresholds 0 and 8', async () => {
  // The recorded stream stopped after this second live block. Bind its outputs below.
  const source = [
    '调整最低库存门槛；表格只显示库存达到门槛的水果，并统计符合的品种数。',
    live('const [threshold, setThreshold] = useState(0);'),
    '<Slider\n  label="最低库存门槛"\n  value={threshold}\n  onChange={setThreshold}\n  min={0}\n  max={15}\n  unit=" 箱"\n  showBounds={true}\n/>',
    live(
      'const inventory = [["苹果", 3], ["梨", 8], ["桃", 15]];',
      'const eligible = inventory.filter(([name, stock]) => stock >= threshold);',
      'const rows = eligible.map(([name, stock]) => [name, `${stock} 箱`]);',
      'const count = eligible.length;',
    ),
    '<Table caption="库存" columns={["水果", "库存"]} rows={rows} />',
    '<Value value={count} />',
  ].join('\n\n');
  const program = compileSource(source, 'filter', 'legacy');
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    const children = () => controller.getSnapshot().tree?.children?.filter(node => node.type !== 'Markdown');
    await expect(controller.apply(program)).resolves.toMatchObject({ status: 'committed' });
    expect(children()).toMatchObject([
      { type: 'Slider', props: { value: 0 } },
      { props: { rows: [['苹果', '3 箱'], ['梨', '8 箱'], ['桃', '15 箱']] } },
      { props: { value: 3 } },
    ]);
    const { nodeId, eventId } = program.bindings[0];
    await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 8 }, program.version))
      .resolves.toMatchObject({ status: 'committed' });
    expect(children()).toMatchObject([
      { type: 'Slider', props: { value: 8 } },
      { props: { rows: [['梨', '8 箱'], ['桃', '15 箱']] } },
      { props: { value: 2 } },
    ]);
  } finally {
    controller.dispose();
  }
});

it('computes a mixed chart array, a named conditional array and mapped table rows', async () => {
  const source = [
    live(
      'const [n, setN] = useState(8);',
      'const rate = 64 + n;',
      'const compare = n >= 6 ? [rate, 64] : [64, rate];',
      'const data = [{ name: "苹果", points: 9 }, { name: "梨", points: 5 }];',
      'function row(entry) { return [entry.name, String(entry.points)]; }',
      'const rows = data.filter(entry => entry.points >= n).map(row);',
    ),
    '<BarChart label="解决率" labels={["基线", "当前"]} values={[64, rate]} />',
    '<LineChart label="对比" labels={["基线", "当前"]} values={[64, 64]} compareName="方案" compareValues={compare} />',
    '<Table caption="结果" columns={["项目", "分数"]} rows={rows} />',
  ].join('\n');
  const program = compileSource(source, 'collections', 'legacy');
  expect(validateProgram(program).ok).toBe(true);
  expect(program.sites.slice(1)).toEqual([
    { id: 'n1', type: 'BarChart', fields: ['values'] },
    { id: 'n2', type: 'LineChart', fields: ['compareValues'] },
    { id: 'n3', type: 'Table', fields: ['rows'] },
  ]);
  const kinds = program.collections;
  expect(kinds).toEqual({ $out0: 'number[]', compare: 'number[]', rows: 'string[][]' });
  const engine = await createQuickJSEngine();
  try {
    const render = (n: number) => engine.evaluate(program.source, { n }, [...program.outputs, '$ui'], { ...kinds, $ui: 'ui' });
    await expect(render(8)).resolves.toMatchObject({
      $out0: [64, 72], compare: [72, 64], rows: [['苹果', '9']],
      $ui: { type: 'Box', children: [
        { type: 'BarChart', props: { labels: ['基线', '当前'], values: [64, 72] } },
        { type: 'LineChart', props: { values: [64, 64], compareValues: [72, 64] } },
        { type: 'Table', props: { columns: ['项目', '分数'], rows: [['苹果', '9']] } },
      ] },
    });
    await expect(render(4)).resolves.toMatchObject({
      $out0: [64, 68], compare: [64, 68], rows: [['苹果', '9'], ['梨', '5']],
      $ui: { type: 'Box', children: [
        { type: 'BarChart', props: { values: [64, 68] } },
        { type: 'LineChart', props: { compareValues: [64, 68] } },
        { type: 'Table', props: { rows: [['苹果', '9'], ['梨', '5']] } },
      ] },
    });
  } finally {
    engine.dispose();
  }
});

it('renders literal collection properties without declaring computed outputs', async () => {
  const program = compileSource([
    '<DonutChart label="频次" labels={["甲", "乙"]} values={[0, 6]} />',
    '<Table caption="结果" columns={["项目", "分数"]} rows={[["甲", ""], ["乙", "6"]]} />',
  ].join('\n'), 'static', 'legacy');
  expect(program.sites.every(site => site.fields.length === 0)).toBe(true);
  expect(program.outputs).toEqual([]);
  expect(program.collections).toEqual({});
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(program.source, program.states, ['$ui'], { $ui: 'ui' })).resolves.toMatchObject({
      $ui: { type: 'Box', children: [
        { type: 'DonutChart', props: { labels: ['甲', '乙'], values: [0, 6] } },
        { type: 'Table', props: { columns: ['项目', '分数'], rows: [['甲', ''], ['乙', '6']] } },
      ] },
    });
  } finally { engine.dispose(); }
});

it('passes native spread and sorting to the engine while retaining collection output validation', async () => {
  const script = live(
    'const [n, setN] = useState(1);',
    'const items = [4, 2];',
    'function sorted() { const values = n ? [...items, n] : [n, ...items]; return values.sort((a, b) => a - b); }',
    'const values = sorted();',
  );
  const chart = '<BarChart label="数量" labels={["甲", "乙", "丙"]} values={[...values]} />';
  const program = compileSource([script, chart].join('\n'), 'spread', 'legacy');
  const sparse = compileSource([
    script, live('const sparseValues = [items[0], , n];'), chart.replace('{[...values]}', '{sparseValues}'),
  ].join('\n'), 'sparse', 'legacy');
  const engine = await createQuickJSEngine();
  try {
    const render = (n: number) => engine.evaluate(
      program.source, { n }, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' },
    );
    await expect(render(1)).resolves.toMatchObject({
      $out0: [1, 2, 4], $ui: { children: [{ type: 'BarChart', props: { values: [1, 2, 4] } }] },
    });
    await expect(render(3)).resolves.toMatchObject({
      $out0: [2, 3, 4], $ui: { children: [{ type: 'BarChart', props: { values: [2, 3, 4] } }] },
    });
    await expect(engine.evaluate(sparse.source, sparse.states, [...sparse.outputs, '$ui'], { ...sparse.collections, $ui: 'ui' }))
      .rejects.toMatchObject({ code: 'output' });
  } finally {
    engine.dispose();
  }
});

it.each([
  'items.map(Math.random)', '[window.value]', '[1, , n]', 'n',
])('rejects %s and locates the start of the invalid property', expression => {
  const source = [
    live('const [n, setN] = useState(1);', 'const items = [1, 2];'),
    '<Box>',
    '  <BarChart label="数量" labels={["项目"]}',
    '    values={',
    `      ${expression}`,
    '    } />',
    '</Box>',
  ].join('\n');
  expect(() => compileSource(source, 'invalid', 'legacy')).toThrow(expect.objectContaining({
    stage: 'compile', line: 7, column: 5,
    element: expect.objectContaining({ openingElement: expect.objectContaining({ name: expect.objectContaining({ name: 'BarChart' }) }) }),
  }));
});

it('locates a shared validation error at its static array property', () => {
  const source = [
    '<Box>',
    '  <Table caption="结果" columns={["项目", "分数"]}',
    '    rows={[["只有一列"]]} />',
    '</Box>',
  ].join('\n');
  expect(() => compileSource(source, 'invalid', 'legacy')).toThrow(expect.objectContaining({
    stage: 'validate', line: 3, column: 5, message: expect.stringContaining('单元格数量'),
    element: expect.objectContaining({ loc: expect.objectContaining({ start: expect.objectContaining({ line: 2 }) }) }),
  }));
});

it('treats the total program size as a global limit when validation reaches it in an event binding', () => {
  const source = [
    live('const [n, setN] = useState(1);', `const text = "${'A'.repeat(55_000)}";`),
    ...Array<string>(5).fill('<Button label="增加" onClick={() => setN(n + 1)} />'),
  ].join('\n');
  const compiler = new SourceCompiler('limits', { recover: true, protocol: 'legacy' });
  expect(compiler.replace(source, true)).toEqual({
    diagnostic: { stage: 'validate', line: 9, column: 20, message: expect.stringContaining('超过 256 KiB') },
  });
});
