import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource } from './index';

const script = [
  'const [rows, setRows] = useState([{ id: "a", name: "甲" }, { id: "b", name: "乙" }]);',
  'const [enabled, setEnabled] = useState(true);',
];

function compile(expression: string) {
  const source = ['@@js', ...script, '@@end', '@@jsx', `<Box>{${expression}}</Box>`, '@@end', ''].join('\n');
  return compileSource(source, 'dynamic-view', 'cfg');
}

it('renders keyed nested JSX and reconstructs just the selected callback', async () => {
  const program = compile(`enabled && rows.map(({ id, name }) => {
    return <Row key={id}>
      <Input label="名称" value={name} onChange={value => setRows(previous =>
        previous.map(row => row.id === id ? { ...row, name: value } : row))} />
      <Button label="删除" onClick={() => setRows(previous => previous.filter(row => row.id !== id))} />
      {name === "甲" ? <Text>{name}项</Text> : null}
    </Row>;
  })`);
  expect(program.regions[0].sites).toEqual([
    { type: 'Row', fields: [] },
    { type: 'Input', fields: ['value'], writes: ['rows', 'enabled'], transaction: true },
    { type: 'Button', fields: [], writes: ['rows', 'enabled'], transaction: true },
    { type: 'Text', fields: ['content'] },
  ]);
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const getRows = () => runtime.getSnapshot().tree!.children![0].children!;
    const rows = getRows();
    expect(rows).toMatchObject([
      { type: 'Row', props: {}, children: [
        { type: 'Input', props: { label: '名称', value: '甲' } },
        { type: 'Button', props: { label: '删除' } },
        { type: 'Text', props: { content: '甲项' } },
      ] },
      { type: 'Row', props: {}, children: [
        { type: 'Input', props: { label: '名称', value: '乙' } },
        { type: 'Button', props: { label: '删除' } },
      ] },
    ]);
    expect(await runtime.setState('rows', [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }])).toEqual({ status: 'committed' });
    expect(getRows().map(node => node.id)).toEqual([rows[1].id, rows[0].id]);
    const input = rows[0].children![0];
    const button = rows[1].children![1];
    if (input.type !== 'Input' || button.type !== 'Button') throw new Error('Missing row controls');
    expect(await runtime.dispatch({ type: 'input', nodeId: input.id, eventId: input.props.onChange, value: '更名' }, 1))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ enabled: true, rows: [{ id: 'b', name: '乙' }, { id: 'a', name: '更名' }] });
    const remove = { type: 'click', nodeId: button.id, eventId: button.props.onClick } as const;
    expect(await runtime.dispatch(remove, 1)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ enabled: true, rows: [{ id: 'a', name: '更名' }] });
    const before = runtime.getSnapshot();
    expect(await runtime.dispatch(remove, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot().state).toBe(before.state);
    expect(await runtime.setState('enabled', false)).toEqual({ status: 'committed' });
    expect(getRows()).toEqual([]);
  } finally {
    runtime.dispose();
  }
});

it('flattens nested arrays, normalizes numeric keys and supports direct setters on keyed controls', async () => {
  const program = compile('[[<Checkbox key={13} label="开关" checked={enabled} onChange={setEnabled} />], null]');
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const id = JSON.stringify([program.regions[0].id, [[0, '13']]]);
    const controls = runtime.getSnapshot().tree!.children![0].children!;
    expect(controls).toMatchObject([
      { id, type: 'Checkbox', props: { label: '开关', checked: true } },
    ]);
    const control = controls[0];
    if (control.type !== 'Checkbox') throw new Error('Missing keyed checkbox');
    expect(await runtime.dispatch({ type: 'check', nodeId: id, eventId: control.props.onChange, value: false }, 1))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual({ ...program.states, enabled: false });
    expect(runtime.getSnapshot().tree!.children![0].children![0]).toMatchObject({ id, props: { checked: false } });
  } finally {
    runtime.dispose();
  }
});

it.each([
  'rows.map(row => <Text content={row.name} />)',
  '[<Text key={1} content="甲" />, <Text key="1" content="乙" />]',
  '<Text key="" content="甲" />',
  '<Text key={undefined} content="甲" />',
])('rejects missing, invalid or duplicate sibling keys %#', async expression => {
  const program = compile(expression);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(program.source, program.states, ['$ui'], { $ui: 'ui' })).rejects.toThrow();
  } finally {
    engine.dispose();
  }
});

it.each([
  '<Unknown />',
  '<Image asset={rows[0].name} alt="图片" />',
  '<Text content="甲" onClick={() => setRows([])} />',
  '<Button label="删除" onClick={() => fetch("https://invalid.example")} />',
])('rejects unregistered components, props, resources and event permissions %#', expression => {
  expect(() => compile(expression)).toThrow();
});

it.each([
  { expression: '<Text content={setRows([])} />', phase: 'evaluation' },
  { expression: 'rows.map(enabled => <Checkbox key={enabled.id} label="开关" checked={enabled} onChange={setEnabled} />)', phase: 'tree' },
])('rejects invalid dynamic rendering during $phase', async ({ expression, phase }) => {
  const valid = compile('<Text content="初始" />');
  const invalid = { ...compile(expression), version: 2 };
  const runtime = new RuntimeController(valid.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(valid)).toEqual({ status: 'committed' });
    const before = runtime.getSnapshot();
    expect(await runtime.apply(invalid)).toMatchObject({ status: 'rejected', diagnostic: { phase } });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot().state).toBe(before.state);
    expect(runtime.getSnapshot().version).toBe(1);
  } finally { runtime.dispose(); }
});
