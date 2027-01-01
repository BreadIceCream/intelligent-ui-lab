import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler } from './index';

function source(protocol: ModelProtocol, jsx: string): string {
  const md = '调整比例。';
  const js = 'const [rate, setRate] = useState(20);';
  switch (protocol) {
    case 'cfg': return `@@md\n${md}\n@@end\n@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`;
    case 'json': return JSON.stringify({ blocks: [{ md }, { js }, { jsx }] });
    case 'legacy': return `${md}\n\`\`\`js live\n${js}\n\`\`\`\n${jsx}`;
  }
}

const button = '<Button label="恢复比例" onClick={() => setRate(5)} />';
const cases = [
  {
    title: '补回前序 Text',
    invalid: '<Text unrecognized="无效" content="说明" />',
    corrected: '<Text content="说明" />',
  },
  {
    title: '补回回调无效的前序 Button',
    invalid: '<Button label="恢复比例" onClick={() => setUnknownRate(5)} />',
    corrected: button,
  },
  {
    title: '补回包含交互控件的前序子树',
    invalid: `<Card unrecognized="无效"><Box>${button}<Text content="说明" /></Box></Card>`,
    corrected: `<Card><Box>${button}<Text content="说明" /></Box></Card>`,
  },
];

describe.each(modelProtocols)('%s 恢复的节点和事件身份', protocol => {
  it.each(cases)('$title 后继续处理原滑块事件并保留用户值', async ({ invalid, corrected }) => {
    const withPrefix = (prefix: string) => source(protocol, [
      '<Box>', prefix, '<Slider label="比例" value={rate} onChange={setRate} />',
      '<Text content={"当前比例 " + rate} />', '</Box>',
    ].join('\n'));
    const original = withPrefix(invalid);
    const correctedSource = withPrefix(corrected);
    const answerId = 'stable-identity';
    const compiler = new SourceCompiler(answerId, { protocol, recover: true });
    expect(() => compileSource(original, answerId, protocol)).toThrow();
    const recovered = compiler.replace(original, true);
    expect(recovered.diagnostic).toBeUndefined();
    expect(recovered.diagnostics).toHaveLength(1);
    const initial = recovered.snapshot!;
    expect(initial.bindings).toHaveLength(1);
    const binding = initial.bindings[0];
    const { nodeId, eventId } = binding;
    expect(initial.sites).toContainEqual({ id: nodeId, type: 'Slider', fields: ['value'], read: 'rate' });

    const controller = new RuntimeController(answerId, await createQuickJSEngine());
    try {
      await expect(controller.apply(initial)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().tree?.children?.[1].children?.map(node => node.type)).toEqual(['Slider', 'Text']);
      const event = { type: 'change', nodeId, eventId, value: 35 } as const;
      await expect(controller.dispatch(event, initial.version)).resolves.toEqual({ status: 'committed' });

      const replacement = compiler.replace(correctedSource, true);
      expect(replacement.diagnostics).toBeUndefined();
      const next = replacement.snapshot!;
      expect({ ...next, version: 1 }).toEqual(compileSource(correctedSource, answerId, protocol));
      expect(next.bindings).toContainEqual(binding);
      expect(next.sites).toEqual(expect.arrayContaining(initial.sites));
      await expect(controller.apply(next)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot()).toMatchObject({ state: { rate: 35 } });
      expect(controller.getSnapshot().tree?.children?.[1].children?.slice(-2)).toMatchObject([
        { id: nodeId, type: 'Slider', props: { value: 35, onChange: eventId } },
        { type: 'Text', props: { content: '当前比例 35' } },
      ]);
      await expect(controller.dispatch({ ...event, value: 42 }, next.version)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().state).toEqual({ rate: 42 });
    } finally {
      controller.dispose();
    }
  });
});

it('在隔离无效子树之前执行模板节点预算', () => {
  const compiler = new SourceCompiler('limit', { protocol: 'cfg', recover: true });
  const tooManyNodes = `<Box unrecognized="无效">${'<Divider />'.repeat(1022)}</Box>`;
  expect(compiler.replace(source('cfg', tooManyNodes), true)).toMatchObject({
    diagnostic: { stage: 'compile', message: '模板最多 1024 个节点' },
  });
});
