import { modelProtocols, type ModelProtocol, type UINode, type UIEvent } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource } from './index';

function source(protocol: ModelProtocol, js: string, jsx: string) {
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, { jsx }] });
  if (protocol === 'cfg') return `@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`;
  return `\x60\x60\x60js live\n${js}\n\x60\x60\x60\n${jsx}\n`;
}

function node(tree: UINode, type: UINode['type']): UINode | undefined {
  if (tree.type === type) return tree;
  for (const child of tree.children ?? []) {
    const match = node(child, type);
    if (match) return match;
  }
}

async function run(protocol: ModelProtocol, js: string, jsx: string, check: (runtime: RuntimeController) => Promise<void>) {
  const program = compileSource(source(protocol, js, jsx), 'projection', protocol);
  const runtime = new RuntimeController('projection', await createQuickJSEngine());
  try {
    expect((await runtime.apply(program)).status).toBe('committed');
    await check(runtime);
  } finally {
    runtime.dispose();
  }
}

function read(runtime: RuntimeController, type: UINode['type']) {
  return node(runtime.getSnapshot().tree!, type)!;
}

function event(runtime: RuntimeController, type: UINode['type'], input: Pick<UIEvent, 'type'> & { value: unknown }) {
  const found = read(runtime, type);
  const props = found.props as { onChange: string };
  return runtime.dispatch({ ...input, nodeId: found.id, eventId: props.onChange } as UIEvent, 1);
}

const switching = [
  'const [selected, setSelected] = useState("原场");',
  'const [later, setLater] = useState(false);',
  'const opts = later ? ["新场一", "新场二"] : ["原场", "备选"];',
  'const display = opts.includes(selected) ? selected : opts[0];',
].join('\n');

describe.each(modelProtocols)('%s 控件派生读值', protocol => {
  it.each(['display', 'opts.includes(selected) ? selected : opts[0]'])('选择回退 %s 保留原选择并允许真实写回', async value => {
    await run(protocol, switching, `<Box>
      <Switch label="换场" checked={later} onChange={setLater} />
      <Select label="场次" options={opts} value={${value}} onChange={setSelected} />
      <Text content={display + ":" + selected} />
    </Box>`, async runtime => {
      const original = read(runtime, 'Select').id;
      expect(read(runtime, 'Select').props).toMatchObject({ value: '原场' });
      expect((await event(runtime, 'Switch', { type: 'check', value: true })).status).toBe('committed');
      expect(runtime.getSnapshot().state.selected).toBe('原场');
      expect(read(runtime, 'Select')).toMatchObject({ id: original, props: { value: '新场一' } });
      expect((await event(runtime, 'Select', { type: 'select', value: '原场' })).status).toBe('rejected');
      expect((await event(runtime, 'Select', { type: 'select', value: '新场二' })).status).toBe('committed');
      expect(runtime.getSnapshot().state.selected).toBe('新场二');
      expect(read(runtime, 'Text').props).toMatchObject({ content: '新场二:新场二' });
    });
  });
});

it('固定选项和日期边界按实际读值校验', async () => {
  await run('cfg',
    'const [s,setS]=useState("保留"); const [d,setD]=useState("2029-04-04");',
    `<Box>
      <Select label="选项" options={["甲","乙"]} value={s === "保留" ? "甲" : s} onChange={setS}/>
      <DatePicker label="日期" min="2029-04-01" max="2029-04-30" value={d.trim()} onChange={setD}/>
    </Box>`, async runtime => {
      expect(read(runtime, 'Select').props).toMatchObject({ value: '甲' });
      expect((await event(runtime, 'Select', { type: 'select', value: '乙' })).status).toBe('committed');
      expect(runtime.getSnapshot().state.s).toBe('乙');
      expect(read(runtime, 'DatePicker').props).toMatchObject({ value: '2029-04-04' });
      expect((await event(runtime, 'DatePicker', { type: 'input', value: '2029-05-01' })).status).toBe('rejected');
      expect((await event(runtime, 'DatePicker', { type: 'input', value: '2029-04-05' })).status).toBe('committed');
      expect(runtime.getSnapshot().state.d).toBe('2029-04-05');
    });
});

it('派生布尔事件可转换载荷，数值及区间仍验证实际边界', async () => {
  await run('cfg', 'const [n,setN]=useState(22); const [range,setRange]=useState([22,24]);', `<Box>
    <Switch label="启用" checked={n > 20} onChange={checked => setN(checked ? 22 : 20)}/>
    <Stepper label="数量" min={20} max={50} value={n + 0} onChange={setN}/>
    <RangeSlider label="范围" min={20} max={50} value={[range[0], range[1]]} onChange={setRange}/>
  </Box>`, async runtime => {
    expect(read(runtime, 'Switch').props).toMatchObject({ checked: true });
    expect((await event(runtime, 'Switch', { type: 'check', value: false })).status).toBe('committed');
    expect(runtime.getSnapshot().state.n).toBe(20);
    expect((await event(runtime, 'Stepper', { type: 'change', value: 24 })).status).toBe('committed');
    expect(read(runtime, 'Switch').props).toMatchObject({ checked: true });
    expect((await event(runtime, 'RangeSlider', { type: 'range', value: [27, 29] })).status).toBe('committed');
    expect(runtime.getSnapshot().state.range).toEqual([27, 29]);
  });
});

it('动态 JSX 的派生读取及直接 setter 保留原键', async () => {
  await run('cfg', switching, `<Box>{[1].map(key =>
    <Select key={key} label="场次" options={opts} value={display} onChange={setSelected}/>
  )}</Box>`, async runtime => {
    const original = read(runtime, 'Select').id;
    expect((await event(runtime, 'Select', { type: 'select', value: '备选' })).status).toBe('committed');
    expect(read(runtime, 'Select')).toMatchObject({ id: original, props: { value: '备选' } });
    expect(runtime.getSnapshot().state.selected).toBe('备选');
  });
});

it('合法载荷求出越界读值时回滚原写入', async () => {
  await run('cfg', 'const [n,setN]=useState(22);',
    '<Stepper label="数量" min={20} max={50} value={n === 24 ? 400 : n} onChange={setN}/>', async runtime => {
      expect((await event(runtime, 'Stepper', { type: 'change', value: 24 })).status).toBe('rejected');
      expect(runtime.getSnapshot().state.n).toBe(22);
      expect(read(runtime, 'Stepper').props).toMatchObject({ value: 22 });
    });
});

const independentState = 'const [a,setA]=useState("A"); const [b,setB]=useState("B"); const value=a.trim();';

it('保留直接读取快路，拒绝未登记的 setter', () => {
  const good = compileSource(source('cfg', independentState, '<Input label="输入" value={a} onChange={setA}/>'), 'projection', 'cfg');
  expect(good.bindings).toEqual([{ nodeId: expect.any(String), eventId: expect.any(String), state: 'a' }]);
  expect(good.sites).toContainEqual(expect.objectContaining({ fields: ['value'], read: 'a' }));
  expect(() => compileSource(source('cfg', independentState,
    '<Input label="输入" value={value} onChange={setMissing}/>'), 'projection', 'cfg')).toThrow();
});

it.each([
  ['<Input label="输入" value={a} onChange={setB}/>', { a: 'A', b: '修改' }, 'A'],
  ['<Input label="输入" value={value} onChange={setB}/>', { a: 'A', b: '修改' }, 'A'],
  ['<Input label="输入" value={String(42)} onChange={setA}/>', { a: '修改', b: 'B' }, '42'],
  ['<Input label="输入" value={value} onChange={x => { setA(x); setB(x); }}/>', { a: '修改', b: '修改' }, '修改'],
  ['<Box>{[0].map(key => <Input key={key} label="输入" value={value} onChange={x=>setB(x)}/>)}</Box>',
    { a: 'A', b: '修改' }, 'A'],
  ['<Box>{[0].map(key => <Input key={key} label="输入" value={a} onChange={setB}/>)}</Box>',
    { a: 'A', b: '修改' }, 'A'],
] as const)('读值与真实获授权写入独立 %s', async (jsx, state, value) => {
  await run('cfg', independentState, jsx, async runtime => {
    expect(await event(runtime, 'Input', { type: 'input', value: '修改' })).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().state).toEqual(state);
    expect(read(runtime, 'Input').props).toMatchObject({ value });
  });
});

it('由工厂构造的回调捕获 setter，并在事件期间转换载荷', async () => {
  const js = independentState + ' const handler = setter => text => setter(text.trim());';
  await run('cfg', js, '<Input label="输入" value={a} onChange={handler(setB)}/>', async runtime => {
    expect(await event(runtime, 'Input', { type: 'input', value: ' 修改 ' })).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot()).toMatchObject({ eventCount: 1, state: { a: 'A', b: '修改' } });
    expect(read(runtime, 'Input').props).toMatchObject({ value: 'A' });
  });
});

it('直接和间接 setter 均拒绝不兼容的载荷', async () => {
  const toggle = (handler: string) => `<Switch label="开关" checked={a === "A"} onChange={${handler}}/>`;
  expect(() => compileSource(source('cfg', independentState, toggle('setA')), 'projection', 'cfg')).toThrow(
    expect.objectContaining({ stage: 'compile', attribute: 'onChange' }),
  );
  await run('cfg', independentState + ' const write = setA;', toggle('write'), async runtime => {
    const before = runtime.getSnapshot();
    expect(await event(runtime, 'Switch', { type: 'check', value: false })).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'evaluation' },
    });
    expect(runtime.getSnapshot().tree).toBe(before.tree);
    expect(runtime.getSnapshot().state).toBe(before.state);
    expect(runtime.getSnapshot().eventCount).toBe(0);
  });
});

it.each([
  ['compile', 'unknown', '<Input key={row} label={local} value={name} onChange={setName} unknown={true}/>'],
  ['compile', 'onChange', '<Input key={row} label={local} value={name} onChange={(v, ignored) => setMissing(v)}/>'],
  ['validate', 'label', '<Input key={row} label={true} value={name} onChange={setName}/>'],
] as const)('动态 %s 故障带所属 JSX 与词法局部名', (stage, attribute, element) => {
  const raw = source('cfg', 'const [name,setName]=useState("原名");', `<Box>{[1].map(row => {
    const local = String(row);
    return ${element};
  })}</Box>`);
  expect(() => compileSource(raw, 'projection', 'cfg')).toThrow(expect.objectContaining({
    stage, attribute, viewOffset: expect.any(Number),
    viewSite: {
      node: expect.objectContaining({ start: raw.indexOf('<Input'), end: raw.indexOf('<Input') + element.length }),
      locals: new Set(['row', 'local']),
    },
  }));
});
