import type { UINode } from '@iui/protocol';
import { expect, it } from 'vitest';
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
    { type: 'Input', fields: ['value'], writes: ['rows'] },
    { type: 'Button', fields: [], writes: ['rows'] },
    { type: 'Text', fields: ['content'] },
  ]);
  const engine = await createQuickJSEngine();
  try {
    const initial = program.states;
    const result = await engine.evaluate(program.source, initial, ['$ui'], { $ui: 'ui' });
    const root = result.$ui as UINode;
    const rows = root.children![0].children!;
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
    const reorderState = { ...initial, rows: [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }] };
    const reordered = await engine.evaluate(program.source, reorderState, ['$ui'], { $ui: 'ui' });
    expect((reordered.$ui as UINode).children![0].children!.map(node => node.id)).toEqual([rows[1].id, rows[0].id]);
    const target = rows[0].children![0].id;
    await expect(engine.evaluate(program.source, { ...reorderState, $target: target, $event: '更名' }, ['rows'], { rows: 'data' }))
      .resolves.toEqual({ rows: [{ id: 'b', name: '乙' }, { id: 'a', name: '更名' }] });
    const removal = rows[1].children![1].id;
    const after = await engine.evaluate(program.source, { ...reorderState, $target: removal }, ['rows'], { rows: 'data' });
    expect(after).toEqual({ rows: [{ id: 'a', name: '甲' }] });
    await expect(engine.evaluate(program.source, { ...reorderState, ...after, $target: removal }, ['rows'], { rows: 'data' }))
      .rejects.toThrow();
    await expect(engine.evaluate(program.source, { ...initial, enabled: false }, ['$ui'], { $ui: 'ui' }))
      .resolves.toMatchObject({ $ui: { type: 'Box', children: [{ type: 'Box', children: [] }] } });
  } finally {
    engine.dispose();
  }
});

it('flattens nested arrays, normalizes numeric keys and supports direct setters on keyed controls', async () => {
  const program = compile('[[<Checkbox key={13} label="开关" checked={enabled} onChange={setEnabled} />], null]');
  const engine = await createQuickJSEngine();
  try {
    const initial = program.states;
    const result = await engine.evaluate(program.source, initial, ['$ui'], { $ui: 'ui' });
    const id = JSON.stringify([program.regions[0].id, [[0, '13']]]);
    expect((result.$ui as UINode).children![0].children).toMatchObject([
      { id, type: 'Checkbox', props: { label: '开关', checked: true } },
    ]);
    await expect(engine.evaluate(program.source, { ...initial, $target: id, $event: false }, ['enabled']))
      .resolves.toEqual({ enabled: false });
  } finally {
    engine.dispose();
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
  '<Text content={setRows([])} />',
  '<Button label="删除" onClick={() => fetch("https://invalid.example")} />',
  'rows.map(enabled => <Checkbox key={enabled.id} label="开关" checked={enabled} onChange={setEnabled} />)',
])('rejects unregistered components, props, resources and event permissions %#', expression => {
  expect(() => compile(expression)).toThrow();
});
