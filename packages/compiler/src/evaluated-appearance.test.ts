import { expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { SourceCompiler } from './index';

function fixture(protocol: ModelProtocol) {
  const js = 'const [days, setDays] = useState(7); const tone = days >= 7 ? "accent" : "violet";';
  const jsx = `<Box>
    <Stepper label="剩余天数" value={days} onChange={setDays} />
    <Value value={days} tone={tone} unit="天" />
    {["private-row"].map(key => <Card key={key}>
      <Value value={days * 2} tone={tone} />
    </Card>)}
  </Box>`;
  const tail = '<Text>后续内容</Text>';
  if (protocol === 'legacy') return ['```js live\n' + js + '\n```\n' + jsx + '\n', tail + '\n'];
  if (protocol === 'cfg') return ['@@js\n' + js + '\n@@end\n@@jsx\n' + jsx + '\n@@end\n', '@@jsx\n' + tail + '\n@@end\n'];
  return [JSON.stringify({ blocks: [{ js }, { jsx }] }).slice(0, -2), ',' + JSON.stringify({ jsx: tail }) + ']}'];
}

it.each(modelProtocols)('%s 流中恢复求值后的外观，输入跨版本保留且表达式可以重新生效', async protocol => {
  const [prefix, suffix] = fixture(protocol);
  const compiler = new SourceCompiler('appearance-stream', { protocol, recover: true });
  const controller = new RuntimeController('appearance-stream', await createQuickJSEngine(), { recoverAppearance: true });
  const nodes = () => controller.getSnapshot().tree!.children![0].children!;
  function change(value: number) {
    const [stepper] = nodes();
    if (stepper.type !== 'Stepper') throw Error('未显示天数控件');
    return controller.dispatch({ type: 'change', value, nodeId: stepper.id, eventId: stepper.props.onChange },
      controller.getSnapshot().version);
  }
  try {
    const first = compiler.replace(prefix);
    expect(first.repairs).toBeUndefined();
    expect(await controller.apply(first.snapshot)).toEqual({ status: 'committed' });
    const identity = nodes().map(node => node.id);
    expect(await change(6)).toEqual({ status: 'committed' });
    const last = compiler.replace(prefix + suffix, true);
    expect(last.repairs).toBeUndefined();
    expect(compiler.source).toBe(prefix + suffix);
    expect(await controller.apply(last.snapshot)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({
      eventCount: 1, state: { days: 6 }, visualRecoveryCount: 2, diagnostic: null,
    });
    expect(JSON.stringify(controller.getSnapshot().visualRecoveries)).not.toContain('private-row');
    expect(nodes().map(node => node.id)).toEqual(identity);
    expect(nodes()[1].props).toMatchObject({ value: 6, unit: '天' });
    expect(nodes()[1].props).not.toHaveProperty('tone');
    expect(nodes()[2].children![0].props).toMatchObject({ value: 12 });
    expect(nodes()[2].children![0].props).not.toHaveProperty('tone');
    expect(controller.getSnapshot().tree!.children!.at(-1)?.props).toMatchObject({ content: '后续内容' });
    expect(await change(7)).toEqual({ status: 'committed' });
    expect(nodes()[1].props).toMatchObject({ value: 7, tone: 'accent' });
    expect(nodes()[2].children![0].props).toMatchObject({ value: 14, tone: 'accent' });
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 2, visualRecoveryCount: 0, visualRecoveries: [] });
  } finally { controller.dispose(); }
});
