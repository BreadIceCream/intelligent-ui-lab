// @vitest-environment node
import { expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

const js = 'const [n, setN] = useState(2);';
const jsx = `<Card padding="md" paddingX={n > 2 ? "xl" : "xs"} radius="xl">
  <Stepper label="组数" description="调整分组数量" value={n} onChange={setN} />
  <Grid columnGap="xs" rowGap="lg">
    {[1, 2].map(i => <Text key={i} italic={n > i} color={n > 2 ? "danger" : "info"} weight="bold">{n * i}</Text>)}
  </Grid>
  <LineChart label="数量" labels={["甲","乙"]} values={[n,n+1]} showDots={false} strokeWidth={n > 2 ? 3 : 2} />
</Card>`;

function encode(protocol: ModelProtocol, block: string) {
  if (protocol === 'legacy') return `\`\`\`js live\n${js}\n\`\`\`\n${block}\n`;
  if (protocol === 'cfg') return `@@js\n${js}\n@@end\n@@jsx\n${block}\n@@end\n`;
  return JSON.stringify({ blocks: [{ js }, { jsx: block }] });
}

it.each(modelProtocols)('%s 保留对同一属性的字面量覆盖、派生值和动态子树', async protocol => {
  const program = compileSource(encode(protocol, jsx), 'style', protocol);
  const runtime = new RuntimeController('style', await createQuickJSEngine());
  const card = () => runtime.getSnapshot().tree?.children?.[0];
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(card()).toMatchObject({
      props: { padding: 'md', paddingX: 'xs', radius: 'xl' },
      children: [
        { props: { value: 2, description: '调整分组数量' } },
        { props: { columnGap: 'xs', rowGap: 'lg' }, children: [
          { props: { italic: true, weight: 'bold', color: 'info' } },
          { props: { italic: false, weight: 'bold', color: 'info' } },
        ] },
        { props: { showDots: false, strokeWidth: 2, values: [2, 3] } },
      ],
    });
    const control = card()?.children?.[0];
    if (control?.type !== 'Stepper') throw new Error('应有步进控件');
    expect(await runtime.dispatch({ type: 'change', nodeId: control.id, eventId: control.props.onChange, value: 3 },
      program.version)).toEqual({ status: 'committed' });
    expect(card()).toMatchObject({
      props: { padding: 'md', paddingX: 'xl', radius: 'xl' },
      children: [
        { id: control.id, props: { value: 3 } },
        { children: [{ props: { color: 'danger' } }, { props: { italic: true, content: '6' } }] },
        { props: { showDots: false, strokeWidth: 3, values: [3, 4] } },
      ],
    });
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 仅恢复非法外观，保留可操作内容和同级合法字段', protocol => {
  const broken = encode(protocol, jsx.replace('radius="xl"', 'radius="rounded"'));
  expect(() => compileSource(broken, 'bad', protocol)).toThrow();
  const result = new SourceCompiler('bad', { protocol, recover: true }).replace(broken, true);
  expect(result.repairs).toMatchObject([{ code: 'visual.omit' }]);
  expect(result.snapshot).toEqual(compileSource(encode(protocol, jsx.replace('radius="xl"', '')), 'bad', protocol));
  expect(() => compileSource(encode(protocol, jsx.replace('radius="xl"', 'style={{ position: "fixed" }}')), 'bad', protocol)).toThrow();
});
