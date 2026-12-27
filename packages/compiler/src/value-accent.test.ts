import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

const js = 'const [remainingDays, setRemainingDays] = useState(7);';
const jsx = [
  '<Box>',
  '  <Stepper label="剩余天数" value={remainingDays} onChange={setRemainingDays} />',
  '  <Value value={remainingDays} unit="天" size="lg" emphasis={true} tone="accent" />',
  '  {[1].map(offset => <Value key={offset} value={remainingDays + offset} unit="天" precision={1} tone="accent" />)}',
  '  <Value value={remainingDays} tone={remainingDays >= 7 ? "accent" : "warning"} />',
  '</Box>',
].join('\n');

function encode(protocol: ModelProtocol, view: string): string {
  if (protocol === 'legacy') return `\`\`\`js live\n${js}\n\`\`\`\n${view}\n`;
  if (protocol === 'cfg') return `@@js\n${js}\n@@end\n@@jsx\n${view}\n@@end\n`;
  return JSON.stringify({ blocks: [{ js }, { jsx: view }] });
}

it.each(modelProtocols)('%s 严格编译固定和动态强调色，修改天数后继续计算读数', async protocol => {
  const program = compileSource(encode(protocol, jsx), 'value-accent', protocol);
  const runtime = new RuntimeController('value-accent', await createQuickJSEngine());
  const nodes = () => runtime.getSnapshot().tree?.children?.[0].children ?? [];
  const readings = (days: number, adaptiveTone: string) => [
    { type: 'Value', props: { value: days, unit: '天', size: 'lg', emphasis: true, tone: 'accent' } },
    { type: 'Value', props: { value: days + 1, unit: '天', precision: 1, tone: 'accent' } },
    { type: 'Value', props: { value: days, tone: adaptiveTone } },
  ];
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(nodes().slice(1)).toMatchObject(readings(7, 'accent'));
    const [stepper] = nodes();
    if (stepper?.type !== 'Stepper') throw new Error('缺少天数控件');
    expect(await runtime.dispatch({ type: 'change', nodeId: stepper.id, eventId: stepper.props.onChange, value: 6 }, program.version))
      .toEqual({ status: 'committed' });
    expect(nodes().slice(1)).toMatchObject(readings(6, 'warning'));
  } finally {
    runtime.dispose();
  }
});

it.each(modelProtocols)('%s 恢复模式保留合法强调色，按原文位置省略未知样式', protocol => {
  const compiler = new SourceCompiler('value-accent', { protocol, recover: true });
  const validSource = encode(protocol, jsx);
  const valid = compiler.replace(validSource, true);
  expect(valid.diagnostic ?? valid.diagnostics).toBeUndefined();
  expect(valid.repairs).toBeUndefined();

  const unknownTone = 'tone="violet"';
  const invalidSource = encode(protocol, jsx.replaceAll('tone="accent"', unknownTone));
  expect(() => compileSource(invalidSource, 'value-accent', protocol)).toThrow();
  const recovered = new SourceCompiler('value-accent', { protocol, recover: true }).replace(invalidSource, true);
  const repairSpans = recovered.repairs?.map(({ code, start, end }) => [code, invalidSource.slice(start, end)]);
  const rawTone = protocol === 'json' ? JSON.stringify(unknownTone).slice(1, -1) : unknownTone;
  expect(repairSpans).toEqual([['visual.omit', rawTone], ['visual.omit', rawTone]]);

  const effectiveSource = applyRepairRecords(invalidSource, recovered.repairs!);
  expect(effectiveSource).toBe(encode(protocol, jsx.replaceAll('tone="accent"', '')));
  expect(recovered.snapshot).toEqual(compileSource(effectiveSource, 'value-accent', protocol));
});
