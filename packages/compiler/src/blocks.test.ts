import type { ProgramSnapshot } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler, validateSourceProtocol, inspectPlan } from './index';

type Block = readonly [kind: 'md' | 'js' | 'jsx', content: string];

function splitSource(protocol: 'cfg' | 'json', blocks: readonly Block[]): string[] {
  if (protocol === 'cfg') return blocks.map(([kind, content]) => `@@${kind}\n${content}\n@@end\n`);
  return [...blocks.map(([kind, content], index) => (index ? ',' : '{"blocks":[') + JSON.stringify({ [kind]: content })), ']}'];
}

const example = '🎨 示例\n```js live\nconst c = 80;\n```\n<Box />\n邮箱 demo@example.org';
const temperature = [
  ['md', example],
  ['js', 'const [c, setC] = useState(20);'],
  ['jsx', '<Slider label="温度" value={c} onChange={setC} unit="℃" size="lg" tone="accent" min={0} max={100} />'],
  ['js', 'const f = c * 1.8 + 32;'],
  ['jsx', '<Value value={f} unit="°F" />'],
] as const;

it.each(['cfg', 'json'] as const)('%s 复制按钮使用注册图标，拒绝未登记的字面值', protocol => {
  const compile = (icon: string) => compileSource(splitSource(protocol, [
    ['js', 'const name = "copy";'],
    ['jsx', `<CopyButton text="最新配置" label="复制结果" icon=${icon} />`],
  ]).join(''), 'icons', protocol);
  expect(inspectPlan(compile('"copy"')).root.children?.[0].props).toMatchObject({ icon: 'copy', text: '最新配置' });
  expect(inspectPlan(compile('"code"')).root.children?.[0].props).toMatchObject({ icon: 'code' });
  expect(() => compile('"not-an-icon"')).toThrow();
  expect(inspectPlan(compile('{name}')).targets).toMatchObject([{ prop: 'icon', output: 'name' }]);
});

it.each(['cfg', 'json', 'legacy'] as const)('%s 图标与标签联动，非法值撤销事件的全部写入', async protocol => {
  const script = [
    'const [done, setDone] = useState(false);',
    'const [copyIcon, setCopyIcon] = useState("copy");',
    'const statusIcon = done ? "check" : "clock";',
  ].join('\n');
  const view = [
    '<Button label={done ? "撤销完成" : "标记完成"} icon={done ? "reset" : "check"} onClick={() => { setDone(!done); setCopyIcon(done ? "copy" : "code"); }} />',
    '<CopyButton text="最新计划" icon={copyIcon} />',
    '<Icon name={statusIcon} label="任务状态" />',
    '<Button label="无效设置" onClick={() => { setDone(false); setCopyIcon("https://example.invalid/icon.svg"); }} />',
  ];
  const source = protocol === 'legacy' ? ['```js live', script, '```', ...view].join('\n')
    : splitSource(protocol, [['js', script], ...view.map(body => ['jsx', body] as const)]).join('');
  const program = compileSource(source, 'linked-icons', protocol);
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    await expect(controller.apply(program)).resolves.toEqual({ status: 'committed' });
    const [toggle, invalid] = program.bindings;
    const children = () => controller.getSnapshot().tree?.children;
    expect(children()).toMatchObject([
      { id: toggle.nodeId, props: { label: '标记完成', icon: 'check', onClick: toggle.eventId } },
      { props: { icon: 'copy' } }, { props: { name: 'clock' } }, { id: invalid.nodeId },
    ]);
    const click = ({ nodeId, eventId }: ProgramSnapshot['bindings'][number]) =>
      controller.dispatch({ type: 'click', nodeId, eventId }, program.version);
    await expect(click(toggle)).resolves.toEqual({ status: 'committed' });
    expect(children()).toMatchObject([
      { id: toggle.nodeId, props: { label: '撤销完成', icon: 'reset', onClick: toggle.eventId } },
      { props: { icon: 'code' } }, { props: { name: 'check' } }, { id: invalid.nodeId },
    ]);
    const committed = controller.getSnapshot();
    await expect(click(invalid)).resolves.toMatchObject({ status: 'rejected', diagnostic: {
      phase: 'tree', path: '$.root.children[1].props.icon',
    } });
    expect(controller.getSnapshot()).toMatchObject({ state: { done: true, copyIcon: 'code' }, eventCount: committed.eventCount, tree: committed.tree });
    await expect(click(toggle)).resolves.toEqual({ status: 'committed' });
    expect(controller.getSnapshot().state).toEqual({ done: false, copyIcon: 'copy' });
  } finally {
    controller.dispose();
  }
});

it('要求编译入口显式指定合法协议', () => {
  expect(() => Reflect.apply(compileSource, undefined, ['正文', 'example'])).toThrow(expect.objectContaining({ stage: 'protocol' }));
  expect(() => Reflect.construct(SourceCompiler, ['example'])).toThrow(expect.objectContaining({ stage: 'protocol' }));
  expect(() => Reflect.construct(SourceCompiler, ['example', { protocol: 'other' }]))
    .toThrow(expect.objectContaining({ stage: 'protocol' }));
});

describe.each(['cfg', 'json'] as const)('%s 编译', protocol => {
  it('完整块到达时允许操作控件，后续计算和终止错误保留用户值', async () => {
    const compiler = new SourceCompiler('temperature', { protocol, recover: true });
    const controller = new RuntimeController('temperature', await createQuickJSEngine());
    try {
      const [markdown, state, slider, calc, value, end = ''] = splitSource(protocol, temperature);
      const prefix = markdown + state + slider;
      const first = compiler.append(prefix).snapshot!;
      await expect(controller.apply(first)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().tree?.children).toMatchObject([
        { type: 'Markdown', props: { content: example } },
        { type: 'Slider', props: { value: 20, unit: '℃', size: 'lg', tone: 'accent' } },
      ]);

      const { nodeId, eventId } = first.bindings[0];
      await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 30 }, first.version))
        .resolves.toEqual({ status: 'committed' });
      const next = compiler.append(calc + value).snapshot!;
      await expect(controller.apply(next)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().tree?.children?.at(-1)).toMatchObject({ type: 'Value', props: { value: 86, unit: '°F' } });

      const incomplete = protocol === 'cfg' ? '@@jsx\n<Value value={c' : ',{"jsx":"<Value value={c';
      expect(compiler.append(incomplete)).toEqual({});
      expect(compiler.finish()).toMatchObject({ diagnostic: { stage: 'protocol' } });
      expect(controller.getSnapshot().state).toEqual({ c: 30 });
      expect(controller.getSnapshot().tree?.children?.at(-1)).toMatchObject({ props: { value: 86 } });
      expect(compiler.replace(prefix + calc + value + end, true)).toEqual({});
    } finally {
      controller.dispose();
    }
  });

  it('逐字符、逐 UTF-8 字节与整段编译结果一致', () => {
    const source = splitSource(protocol, temperature).join('');
    const whole = compileSource(source, 'split', protocol);
    const bytes = new TextEncoder().encode(source);
    const decoder = new TextDecoder();
    const chunks = [source.split(''), [...bytes].map(byte => decoder.decode(Uint8Array.of(byte), { stream: true }))];
    for (const parts of chunks) {
      const compiler = new SourceCompiler('split', { protocol });
      let latest: ProgramSnapshot | undefined;
      for (const part of parts) {
        const result = compiler.append(part);
        expect(result.diagnostic).toBeUndefined();
        latest = result.snapshot ?? latest;
      }
      expect(compiler.finish()).toEqual({});
      expect(compiler.source).toBe(source);
      expect({ ...latest, version: 1 }).toEqual(whole);
    }
  });

  it('用原文偏移隔离局部组件错误，后续块与修订保持正确', () => {
    const blocks = [
      ['jsx', '<Box>\n  <Unknown /><Unknown />\n  <Text content="保留" />\n</Box>'],
      ['jsx', '<Divider />'],
    ] as const;
    const parts = splitSource(protocol, blocks);
    const compiler = new SourceCompiler('recover', { protocol, recover: true });
    const failed = compiler.append(parts[0]);
    const columns = [...parts[0].matchAll(/<Unknown/gu)].map(match => protocol === 'json' ? match.index + 1
      : match.index - parts[0].lastIndexOf('\n', match.index));
    expect(failed.diagnostics?.map(({ stage, line, column }) => [stage, line, column])).toEqual(
      columns.map(column => ['compile', protocol === 'json' ? 1 : 3, column]),
    );
    expect(inspectPlan(failed.snapshot!).root.children).toMatchObject([{ children: [{ type: 'Text' }] }]);
    const following = compiler.append(parts.slice(1).join(''));
    expect(following.diagnostics).toBeUndefined();
    expect(inspectPlan(following.snapshot!).root.children).toMatchObject([{ children: [{ type: 'Text' }] }, { type: 'Divider' }]);
    const corrected = compiler.replace(compiler.source.replaceAll('Unknown', 'Divider'), true);
    expect(corrected.diagnostics).toBeUndefined();
    expect(inspectPlan(corrected.snapshot!).root.children?.[0].children?.map(node => node.type)).toEqual(['Divider', 'Divider', 'Text']);
  });

  it('区分包络、Babel 语法及既有预算错误', () => {
    const source = splitSource(protocol, [['jsx', '<Value value={1+} />']]).join('');
    expect(() => validateSourceProtocol(source, protocol)).not.toThrow();
    expect(() => compileSource(source, 'invalid', protocol)).toThrow(expect.objectContaining({ stage: 'parse' }));
    expect(() => validateSourceProtocol(source + '#', protocol)).toThrow(expect.objectContaining({ stage: 'protocol' }));
    expect(() => compileSource(splitSource(protocol, [['md', '大'.repeat(22_000)]]).join(''), 'limit', protocol))
      .toThrow(expect.objectContaining({ stage: 'input' }));
  });
});
