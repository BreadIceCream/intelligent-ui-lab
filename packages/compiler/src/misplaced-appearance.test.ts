import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler, inspectPlan } from './index';

function fixture(protocol: ModelProtocol, js: string, jsx: string, tail = '<Text>后续说明</Text>'): [string, string] {
  if (protocol === 'legacy') return [['```js live', js, '```', jsx, ''].join('\r\n'), `${tail}\r\n`];
  if (protocol === 'cfg') return [`@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`, `@@jsx\n${tail}\n@@end\n`];
  const prefix = JSON.stringify({ blocks: [{ js }, { jsx }] }).slice(0, -2).replace('secondary', 'sec\\u006fndary');
  return [prefix, ',' + JSON.stringify({ jsx: tail }) + ']}'];
}

it.each(modelProtocols)('%s 仅省略已登记的静态和动态容器外观，重编位置准确且流中输入保留', async protocol => {
  const js = 'const [days, setDays] = useState(7);';
  const jsx = `<Box size="md" size={"md"} fullWidth>
    <Stepper label="天数🧪" value={days} onChange={setDays} />
    {[1].map(i => <Card key={i} color="secondary" monospace={false}>
      <Value value={days*2} unit="天" />
    </Card>)}
  </Box>`;
  const [prefix, tail] = fixture(protocol, js, jsx);
  const source = prefix + tail;
  expect(() => compileSource(source, 'misplaced', protocol)).toThrow(/不支持的属性 size/);
  const compiler = new SourceCompiler('misplaced', { recover: true, protocol });
  const controller = new RuntimeController('misplaced', await createQuickJSEngine());
  try {
    const first = compiler.append(prefix);
    expect(first.diagnostics).toBeUndefined();
    expect(first.diagnostic).toBeUndefined();
    expect(first.repairs?.map(({ code }) => code)).toEqual([
      'visual.unrecognized', 'visual.duplicate', 'visual.unrecognized', 'visual.unrecognized', 'visual.unrecognized',
    ]);
    expect(await controller.apply(first.snapshot)).toEqual({ status: 'committed' });
    const originalTree = controller.getSnapshot().tree!;
    const binding = first.snapshot!.bindings[0];
    expect(await controller.dispatch({ type: 'change', nodeId: binding.nodeId, eventId: binding.eventId, value: 6 }, 1))
      .toEqual({ status: 'committed' });

    const continued = compiler.append(tail);
    expect(compiler.finish().diagnostic).toBeUndefined();
    expect(compiler.hasUnresolvedErrors).toBe(false);
    expect(continued.diagnostic).toBeUndefined();
    expect(compiler.source).toBe(source);
    const repairs = continued.repairs ?? first.repairs!;
    const fragments = repairs.map(({ start, end }) => source.slice(start, end));
    expect(fragments).toEqual(protocol === 'json' ? [
      'size=\\"md\\"', 'size={\\"md\\"}', 'fullWidth', 'color=\\"sec\\u006fndary\\"', 'monospace={false}',
    ] : ['size="md"', 'size={"md"}', 'fullWidth', 'color="secondary"', 'monospace={false}']);
    for (const { start, line, column, replacement } of repairs) {
      const lines = source.slice(0, start).split(/\r\n|[\n\r]/u);
      expect([line, column, replacement]).toEqual([lines.length, lines.at(-1)!.length + 1, '']);
    }
    const effective = applyRepairRecords(source, repairs);
    expect({ ...continued.snapshot, version: 1 }).toEqual(compileSource(effective, 'misplaced', protocol));
    expect(await controller.apply(continued.snapshot)).toEqual({ status: 'committed' });
    const snapshot = controller.getSnapshot();
    expect(snapshot).toMatchObject({ state: { days: 6 }, eventCount: 1, diagnostic: null });
    expect(snapshot.program?.bindings[0]).toEqual(binding);
    expect(snapshot.tree?.children?.[0].children?.map(node => node.id)).toEqual(originalTree.children?.[0].children?.map(node => node.id));
    expect(snapshot.tree?.children?.[0].children?.[1].children?.[0]).toMatchObject({ type: 'Value', props: { value: 12, unit: '天' } });
    expect(snapshot.tree?.children?.at(-1)?.props).toMatchObject({ content: '后续说明' });
  } finally { controller.dispose(); }
});

it.each(modelProtocols)('%s 容器不恢复异域、数值、资源、业务、未知和非字面字段', protocol => {
  const invalid = [
    '<Card size="md" size="lg" />', '<Card size="md" size={unknown()} />',
    '<Card size="large" />', '<Card size="other" />', '<Card size={null} />',
    '<Card size={"m"+"d"} />', '<Card size={{value:"md"}} />', '<Card size={["md"]} />',
    '<Card size={fetch("https://example.invalid")} />', '<Card fullWidth="false" />',
    '<Card tone="neutral" />', '<Card variant="plain" />', '<Card weight="normal" />',
    '<Card orientation="vertical" />', '<Card lines={3} />', '<Card columns={2} />',
    '<Card loading="lazy" />', '<Card icon="plus" />', '<Card asset="alpine" />',
    '<Card href="https://example.invalid" />', '<Card disabled={false} />', '<Card when={false} />',
    '<Card content="业务内容" />', '<Card options={["甲"]} />', '<Card sortabel={true} />',
    '<Card onChange={value=>value} />', '<Card {...{size:"md"}} />',
    '<Text radius="md" content="非容器" />',
  ];
  for (const element of invalid) {
    const [prefix, suffix] = fixture(protocol, 'const keep = 1;', ['<Box>', element, '<Text content="保留" />', '</Box>'].join('\n'));
    const compiler = new SourceCompiler('no-misplaced', { recover: true, protocol });
    const result = compiler.replace(prefix + suffix, true);
    expect(result.repairs, element).toBeUndefined();
    expect(result.diagnostics, element).toHaveLength(1);
    expect(inspectPlan(result.snapshot!).root.children?.[0].children, element).toMatchObject([{ type: 'Text', props: { content: '保留' } }]);
    expect(result.snapshot?.bindings, element).toEqual([]);
    expect(result.snapshot?.outputs, element).toEqual([]);
  }
});

it.each(modelProtocols)('%s 动态容器的恶意属性表达式依然隔离', protocol => {
  const [prefix, suffix] = fixture(protocol, 'const values = [1];', `<Box>
    {values.map(i => <Card key={i} size={fetch("https://example.invalid")}><Heading content="隔离" /></Card>)}
    <Text content="保留" />
  </Box>`);
  const compiler = new SourceCompiler('no-dynamic-misplaced', { recover: true, protocol });
  const result = compiler.replace(prefix + suffix, true);
  expect(compiler.hasUnresolvedErrors).toBe(true);
  expect(result.repairs).toBeUndefined();
  expect(result.snapshot?.regions).toEqual([]);
  expect(inspectPlan(result.snapshot!).root.children?.[0].children).toMatchObject([{ type: 'Text', props: { content: '保留' } }]);
});
