import { expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, SourceCompiler, inspectPlan } from './index';

function phases(protocol: ModelProtocol, view: string, declaration: string) {
  const js = 'const [qty, setQty] = useState(1);';
  if (protocol === 'legacy') {
    const block = (code: string) => '```js live\n' + code + '\n```\n';
    return [block(js) + view + '\n', block(declaration)];
  }
  if (protocol === 'cfg') return [
    '@@js\n' + js + '\n@@end\n@@jsx\n' + view + '\n@@end\n',
    '@@js\n' + declaration + '\n@@end\n',
  ];
  return ['{"blocks":[' + JSON.stringify({ js }) + ',' + JSON.stringify({ jsx: view }),
    ',' + JSON.stringify({ js: declaration }) + ']}'];
}

it.each(modelProtocols)('%s waits for late view references without losing earlier input or callback scope', async protocol => {
  const view = '<Box><Value value={cost} /><Slider label="数量" value={qty} onChange={setQty} />' +
    '<Button label="增加" onClick={() => setQty(qty + step)} />' +
    '<Text content={[qty].map(v => String(v)).join("")} /></Box>';
  const [first, second] = phases(protocol, view, 'const cost = qty * 5; const step = 2;');
  const compiler = new SourceCompiler('late', { protocol, recover: true });
  const initial = compiler.append(first);
  expect(initial.diagnostics).toBeUndefined();
  const runtime = new RuntimeController('late', await createQuickJSEngine());
  try {
    const start = initial.snapshot!;
    expect(await runtime.apply(start)).toMatchObject({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Text']);
    const [slider] = start.bindings;
    expect(await runtime.dispatch({ type: 'change', nodeId: slider.nodeId, eventId: slider.eventId, value: 4 }, start.version))
      .toMatchObject({ status: 'committed' });
    const ready = compiler.append(second);
    expect(ready.diagnostics).toBeUndefined();
    expect(compiler.finish()).toEqual({});
    expect(compiler.hasUnresolvedErrors).toBe(false);
    const program = ready.snapshot!;
    expect({ ...program, version: 1 }).toEqual(compileSource(first + second, 'late', protocol));
    expect(program.bindings[0]).toEqual(slider);
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().outputs.cost).toBe(20);
    const button = program.bindings[1];
    expect(await runtime.dispatch({ type: 'click', nodeId: button.nodeId, eventId: button.eventId }, program.version))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().outputs.cost).toBe(30);
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s keeps sibling controls and keyed views while a list is waiting or invalid', protocol => {
  const view = '<Box><Slider label="数量" value={qty} onChange={setQty} />' +
    '{later.map(r => <Text key={r.id} content={r.title}/>)}' +
    '{qty > 0 && <Text content="先出现"/>}</Box>';
  for (const missing of [true, false]) {
    const [start, end] = phases(protocol, view, missing ? 'const other = 1;' : 'const later = [{id:1,title:"到达"}];');
    const stream = new SourceCompiler('link', { protocol, recover: true });
    const initial = stream.append(start).snapshot!;
    expect(initial?.bindings).toHaveLength(1);
    expect(initial.regions).toHaveLength(1);
    const update = stream.append(end);
    const terminal = stream.finish();
    const current = terminal.snapshot ?? update.snapshot ?? initial;
    expect(current.bindings).toEqual(initial.bindings);
    expect(current.regions).toHaveLength(missing ? 1 : 2);
    expect(current.regions.at(-1)?.id).toBe(initial.regions[0].id);
    expect(stream.hasUnresolvedErrors).toBe(missing);
  }
});

it.each(modelProtocols)('%s reports references still missing at end and keeps unrelated nodes', protocol => {
  const [first, tail] = phases(protocol, '<Box><Text content="保留" /><Value value={neverDeclared} /></Box>', 'const x = 1;');
  const compiler = new SourceCompiler('missing', { recover: true, protocol });
  const before = compiler.append(first + tail);
  expect(before.diagnostics).toBeUndefined();
  expect(inspectPlan(before.snapshot!).root.children?.[0].children?.map(node => node.type)).toEqual(['Text']);
  expect(compiler.finish().diagnostics).toMatchObject([{ stage: 'compile', line: expect.any(Number) }]);
  expect(compiler.hasUnresolvedErrors).toBe(true);
  expect(() => compileSource(first + tail, 'missing', protocol)).toThrow();
});
