import { modelProtocols, type ModelProtocol, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler, inspectPlan } from './index';

const answerId = 'block-preview';
const setup = 'const [qty, setQty] = useState(2);';
const slider = '<Slider label="份数" value={qty} onChange={setQty} />';
const reading = '<Value value={qty * 6} unit="元" />';
const blockProtocols = ['cfg', 'json'] as const;
const jsonText = (text: string) => JSON.stringify(text).slice(1, -1);

function stream(protocol: ModelProtocol, script = setup) {
  if (protocol === 'json') return {
    start: `{"blocks":[${JSON.stringify({ js: script })},{"jsx":"`,
    text: jsonText, seal: '"}', next: (jsx: string) => `,${JSON.stringify({ jsx })}`, finish: ']}',
  };
  return protocol === 'cfg' ? {
    start: `@@js\n${script}\n@@end\n@@jsx\n`,
    text: (text: string) => text, seal: '\n@@end\n', next: (jsx: string) => `@@jsx\n${jsx}\n@@end\n`, finish: '',
  } : {
    start: `\x60\x60\x60js live\n${script}\n\x60\x60\x60\n`,
    text: (text: string) => text, seal: '\n', next: (jsx: string) => `${jsx}\n`, finish: '',
  };
}

function find<T extends UINode['type']>(tree: UINode | null, type: T): Extract<UINode, { type: T }> | undefined {
  if (tree?.type === type) return tree as Extract<UINode, { type: T }>;
  for (const child of tree?.children ?? []) {
    const match = find(child, type);
    if (match) return match;
  }
}

it.each(modelProtocols)('%s 严格模式等待前一项的声明时保留后一控件的身份', protocol => {
  const input = stream(protocol);
  const compiler = new SourceCompiler(answerId, { protocol });
  const partial = compiler.append(input.start + input.text('<Box><Value value={later}/>' + slider));
  expect(partial.diagnostic).toBeUndefined();
  expect(partial.snapshot?.bindings).toHaveLength(1);
  expect(inspectPlan(partial.snapshot!).root.children?.[0].children?.map(child => child.type)).toEqual(['Slider']);
  const computation = 'const later = qty * 7;';
  const finish = protocol === 'json' ? ',' + JSON.stringify({ js: computation })
    : protocol === 'cfg' ? '@@js\n' + computation + '\n@@end\n'
    : '\x60\x60\x60js live\n' + computation + '\n\x60\x60\x60\n';
  const full = compiler.append(input.text('</Box>') + input.seal + finish + input.finish);
  expect(full.diagnostic).toBeUndefined();
  expect(full.snapshot?.bindings).toEqual(partial.snapshot?.bindings);
  expect({ ...full.snapshot, version: 1 }).toEqual(compileSource(compiler.source, answerId, protocol));
  expect(compiler.finish()).toEqual({});
});

it.each(blockProtocols)('%s 封口前更新同根并可操作，封口后与整份严格编译一致', async protocol => {
  const input = stream(protocol);
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    const first = compiler.append(input.start + input.text(`<Box>\n${slider}\n`)).snapshot!;
    expect(compiler.replace(compiler.source)).toEqual({});
    expect(await runtime.apply(first)).toEqual({ status: 'committed' });
    expect(find(runtime.getSnapshot().tree!, 'Slider')).toBeDefined();
    const { nodeId, eventId } = first.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 7 }, first.version)).toEqual({ status: 'committed' });

    const offset = reading.indexOf('6');
    expect(compiler.append(input.text(reading.slice(0, offset)))).toEqual({});
    const next = compiler.append(input.text(reading.slice(offset))).snapshot!;
    expect(next.version).toBe(first.version + 1);
    expect(next.bindings).toEqual(first.bindings);
    expect(await runtime.apply(next)).toEqual({ status: 'committed' });
    expect(find(runtime.getSnapshot().tree, 'Value')?.props.value).toBe(42);

    expect(compiler.append(input.text('</Box>') + input.seal + input.finish)).toEqual({});
    expect(compiler.finish()).toEqual({});
    expect({ ...next, version: 1 }).toEqual(compileSource(compiler.source, answerId, protocol));
  } finally { runtime.dispose(); }
});

it.each(blockProtocols)('%s 真实坏闭合隔离时保留已公开前缀和用户值，继续显示独立后文', async protocol => {
  const input = stream(protocol);
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    const shown = compiler.append(input.start + input.text(`<Box>${slider}<Text content={later} />`)).snapshot!;
    expect(await runtime.apply(shown)).toEqual({ status: 'committed' });
    expect(find(runtime.getSnapshot().tree!, 'Text')).toBeUndefined();
    const { nodeId, eventId } = shown.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 5 }, shown.version)).toEqual({ status: 'committed' });
    expect(compiler.repairTargets(false)).toEqual([]);

    const next = compiler.append(input.text('</Card>') + input.seal + input.next(reading) + input.finish);
    expect(next.diagnostics).toEqual([expect.objectContaining({ stage: 'parse' })]);
    expect(next.snapshot?.bindings).toEqual(shown.bindings);
    expect(await runtime.apply(next.snapshot!)).toEqual({ status: 'committed' });
    expect(find(runtime.getSnapshot().tree, 'Slider')?.props.value).toBe(5);
    expect(find(runtime.getSnapshot().tree, 'Value')?.props.value).toBe(30);
    expect(find(runtime.getSnapshot().tree, 'Text')).toBeUndefined();
    expect(compiler.finish()).toEqual({});
    expect(compiler.hasUnresolvedErrors).toBe(true);
    expect(() => compileSource(compiler.source, answerId, protocol)).toThrow(expect.objectContaining({ stage: 'parse' }));
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 等真实封口才把临时可见根内的错误纳入正式修复', protocol => {
  const input = stream(protocol);
  const missingLabel = slider.replace(' label="份数"', '');
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const before = compiler.append(input.start + input.text(`<Box>${missingLabel}<Text content="完成项" />`));
  expect(inspectPlan(before.snapshot!).root.children?.[0].children).toMatchObject([{ type: 'Text', props: { content: '完成项' } }]);
  expect(compiler.hasUnresolvedErrors).toBe(false);
  expect([...compiler.viewFaultOffsets]).toEqual([]);
  expect(compiler.repairTargets(false)).toEqual([]);

  compiler.append(input.text('</Box>') + input.seal + input.finish);
  expect(compiler.hasUnresolvedErrors).toBe(true);
  expect(compiler.repairTargets(false)).toEqual([expect.objectContaining({ kind: 'label', component: 'Slider' })]);
});

it.each(modelProtocols)('%s 合并同块后续检查点，真实封口补齐所有子项', protocol => {
  const input = stream(protocol);
  const compiler = new SourceCompiler(answerId, { protocol });
  let published = 0;
  let latest: ProgramSnapshot | undefined;
  function append(part: string) {
    const result = compiler.append(part);
    expect(result.diagnostic).toBeUndefined();
    if (result.snapshot) { published++; latest = result.snapshot; }
  }
  append(input.start + input.text(`<Box>${slider}`));
  expect(latest?.bindings).toHaveLength(1);
  for (let index = 0; index < 120; index++) append(input.text(`<Text content="条目 ${index}" />`));
  expect(published).toBeLessThan(30);
  expect(published).toBeGreaterThan(4);
  append(input.text('</Box>') + input.seal + input.finish);
  expect(inspectPlan(latest!).root.children?.[0].children).toHaveLength(121);
  expect(compiler.finish()).toEqual({});
  expect({ ...latest, version: 1 }).toEqual(compileSource(compiler.source, answerId, protocol));
});
