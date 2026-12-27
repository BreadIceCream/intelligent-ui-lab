import { parse, parseExpression } from '@babel/parser';
import { expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { ScriptScope } from './expression';

function scopeWithRows() {
  const scope = new ScriptScope();
  const source = `const [rows, setRows] = useState([{ id: "a", name: "甲" }, { id: "b", name: "乙" }]);
    const [enabled, setEnabled] = useState(true);`;
  scope.add(parse(source, { sourceType: 'module' }).program.body);
  return scope;
}

function view(scope: ScriptScope, source: string) {
  return scope.view(parseExpression(source, { plugins: ['jsx'] }), 'view', 'parent', 0);
}

it('renders keyed nested JSX and reconstructs just the selected callback', async () => {
  const scope = scopeWithRows();
  const program = view(scope, `enabled && rows.map(({ id, name }) => {
    return <Row key={id}>
      <Input label="名称" value={name} onChange={value => setRows(previous =>
        previous.map(row => row.id === id ? { ...row, name: value } : row))} />
      <Button label="删除" onClick={() => setRows(previous => previous.filter(row => row.id !== id))} />
      {name === "甲" ? <Text>{name}项</Text> : null}
    </Row>;
  })`);
  expect(program.templates).toEqual([
    { type: 'Row', props: {}, dynamic: [] },
    { type: 'Input', props: { label: '名称' }, dynamic: ['value'], writes: ['rows'] },
    { type: 'Button', props: { label: '删除' }, dynamic: [], writes: ['rows'] },
    { type: 'Text', props: {}, dynamic: ['content'] },
  ]);
  const engine = await createQuickJSEngine();
  try {
    const initial = Object.fromEntries(scope.states);
    await expect(engine.evaluate(program.source, initial, ['view'], { view: 'data' })).resolves.toEqual({
      view: [
        { site: 0, key: 'a', props: {}, children: [
          { site: 1, props: { value: '甲' }, children: [] },
          { site: 2, props: {}, children: [] },
          { site: 3, props: { content: '甲项' }, children: [] },
        ] },
        { site: 0, key: 'b', props: {}, children: [
          { site: 1, props: { value: '乙' }, children: [] },
          { site: 2, props: {}, children: [] },
        ] },
      ],
    });
    const reordered = { ...initial, rows: [{ id: 'b', name: '乙' }, { id: 'a', name: '甲' }] };
    const target = JSON.stringify([[0, 'a'], [1, null]]);
    await expect(engine.evaluate(program.source, { ...reordered, $target: target, $event: '更名' }, ['rows'], { rows: 'data' }))
      .resolves.toEqual({ rows: [{ id: 'b', name: '乙' }, { id: 'a', name: '更名' }] });
    const removal = JSON.stringify([[0, 'b'], [2, null]]);
    const after = await engine.evaluate(program.source, { ...reordered, $target: removal }, ['rows'], { rows: 'data' });
    expect(after).toEqual({ rows: [{ id: 'a', name: '甲' }] });
    await expect(engine.evaluate(program.source, { ...reordered, ...after, $target: removal }, ['rows'], { rows: 'data' }))
      .rejects.toThrow();
    await expect(engine.evaluate(program.source, { ...initial, enabled: false }, ['view'], { view: 'data' }))
      .resolves.toEqual({ view: [] });
  } finally {
    engine.dispose();
  }
});

it('flattens nested arrays, normalizes numeric keys and supports direct setters on keyed controls', async () => {
  const scope = scopeWithRows();
  const program = view(scope, '[[<Checkbox key={13} label="开关" checked={enabled} onChange={setEnabled} />], null]');
  const engine = await createQuickJSEngine();
  try {
    const initial = Object.fromEntries(scope.states);
    await expect(engine.evaluate(program.source, initial, ['view'], { view: 'data' })).resolves.toEqual({
      view: [{ site: 0, key: '13', props: { checked: true }, children: [] }],
    });
    await expect(engine.evaluate(program.source, { ...initial, $target: '[[0,"13"]]', $event: false }, ['enabled']))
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
])('rejects missing, invalid or duplicate sibling keys %#', async source => {
  const scope = scopeWithRows();
  const program = view(scope, source);
  const engine = await createQuickJSEngine();
  try {
    await expect(engine.evaluate(program.source, Object.fromEntries(scope.states), ['view'], { view: 'data' })).rejects.toThrow();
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
])('rejects unregistered components, props, resources and event permissions %#', source => {
  expect(() => view(scopeWithRows(), source)).toThrow();
});
