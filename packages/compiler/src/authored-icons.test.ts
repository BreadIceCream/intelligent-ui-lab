// @vitest-environment node
import { modelProtocols, validateProgram, validateTree, type ModelProtocol } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { expect, it } from 'vitest';
import { compileSource } from './index';

const path = 'M3 18 9 6l6 12z M13 14l4-8 5 12H4';
const js = 'const [open, setOpen] = useState(false);';
function encode(protocol: ModelProtocol, jsx: string) {
  if (protocol === 'legacy') return `\`\`\`js live\n${js}\n\`\`\`\n${jsx}\n`;
  if (protocol === 'cfg') return `@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`;
  return JSON.stringify({ blocks: [{ js }, { jsx }] });
}

const label = '营地';
function icon(props: Record<string, unknown>) {
  return { id: 'camp', type: 'Icon', props: { label, ...props } };
}

it.each([
  [{}, 'name'], [{ name: 'coffee', d: path }, 'd'], [{ name: 'coffee', viewBox: '0 0 20 20' }, 'viewBox'],
  [{ name: 'coffee', fill: 'currentColor' }, 'fill'], [{ d: path, fill: 'url(example)' }, 'fill'],
  [{ d: path, onClick: 'action' }, 'onClick'], [{ d: path, href: 'https://example.org' }, 'href'],
  [{ d: path, strokeWidth: 9999 }, 'strokeWidth'], [{ d: path, label: '' }, 'label'],
] as const)('拒绝错误来源或额外能力 %j', (props, field) => {
  expect(validateTree(icon(props))).toMatchObject({ ok: false, error: { path: `$.props.${field}` } });
});

it.each(modelProtocols)('%s 同一回答可并用预置图标与自绘动态列表，回放保留来源', async protocol => {
  const jsx = `<Row>
    <Switch label="营业" checked={open} onChange={setOpen} />
    <Icon name={open ? "star" : "coffee"} label="入口" />
    {[1].map(n => <Icon key={n} d="${path}" label="营地" strokeWidth={1.5} color={open ? "accent" : "secondary"} />)}
  </Row>`;
  const program = compileSource(encode(protocol, jsx), 'svg-case', protocol);
  const restored = validateProgram(JSON.parse(JSON.stringify(program)));
  if (!restored.ok) throw new Error(restored.error.path);
  const runtime = new RuntimeController('svg-case', await createQuickJSEngine());
  const items = () => runtime.getSnapshot().tree?.children?.[0]?.children;
  try {
    expect(await runtime.apply(restored.program)).toEqual({ status: 'committed' });
    const [toggle, , custom] = items()!;
    if (toggle.type !== 'Switch') throw new Error('缺少切换控件');
    expect(items()).toMatchObject([{}, { props: { name: 'coffee' } },
      { props: { d: path, color: 'secondary', strokeWidth: 1.5 } }]);
    expect(await runtime.dispatch({ type: 'check', nodeId: toggle.id, eventId: toggle.props.onChange, value: true },
      program.version)).toEqual({ status: 'committed' });
    expect(items()).toMatchObject([{ props: { checked: true } }, { props: { name: 'star' } },
      { id: custom.id, props: { d: path, color: 'accent' } }]);

    expect(program.regions[0].sites).toMatchObject([{ type: 'Icon', fields: ['color'] }]);
    const invalid = { ...program, version: program.version + 1, source: program.source.replace(path, '<svg/>') };
    expect(invalid.source).not.toBe(program.source);
    expect(validateProgram(invalid).ok).toBe(true);
    const committed = runtime.getSnapshot();
    expect(await runtime.apply(invalid)).toMatchObject({ status: 'rejected', diagnostic: {
      phase: 'tree', path: expect.stringMatching(/\.props\.d$/u),
    } });
    const after = runtime.getSnapshot();
    expect(after.tree).toBe(committed.tree);
    expect(after.state).toBe(committed.state);
    expect(after.outputs).toBe(committed.outputs);
    expect(after.version).toBe(committed.version);
    expect(after.eventCount).toBe(committed.eventCount);
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 路径静态校验覆盖动态子树，不允许控件借用几何入口', protocol => {
  for (const jsx of [
    '<Icon d={open ? "M0 0H4" : "M0 1H4"} label="动态路径" />',
    '<Icon d="<svg>" label="文档" />',
    '<Button icon="M3 3L9 9" label="开" onClick={() => setOpen(true)} />',
    '<Row>{[1].map(i => <Icon key={i} d="M0 0L" label={String(i)} />)}</Row>',
    '<Row>{[1].map(i => <Icon key={i} name={open ? "star" : "coffee"} d="M0 0H4" label="冲突" />)}</Row>',
  ]) expect(() => compileSource(encode(protocol, jsx), 'bad-icon', protocol), jsx).toThrow();
});
