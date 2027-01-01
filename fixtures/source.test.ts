import { expect, it } from 'vitest';
import { compileSource, SourceCompiler } from '../packages/compiler/src';
import { RuntimeController } from '../packages/runtime/src/controller';
import { createQuickJSEngine } from '../packages/runtime/src/quickjs';
import type { ProgramSnapshot, UINode } from '../packages/protocol/src';
import { cartSource, proseSource, recipeSource, splitSource, temperatureParts } from './source';

function nodes(root: UINode | null): UINode[] {
  return root ? [root, ...('children' in root ? root.children ?? [] : []).flatMap(nodes)] : [];
}

async function slide(client: RuntimeController, value: number) {
  const { version, program } = client.getSnapshot();
  const { nodeId, eventId } = program!.bindings[0];
  expect(await client.dispatch({ type: 'change', nodeId, eventId, value }, version))
    .toMatchObject({ status: 'committed' });
}

const temperature = temperatureParts.join('');

it('evaluates local functions, arrays, JSX interpolation and an atomic multi-setter action in QuickJS', async () => {
  const source = cartSource;
  const program = compileSource(source, 'cart', 'legacy');
  const client = new RuntimeController('cart', await createQuickJSEngine());
  const { nodeId, eventId } = program.bindings[1];
  const add = () => client.dispatch({ type: 'click', nodeId, eventId }, 1);
  try {
    expect((await client.apply(program)).status).toBe('committed');
    expect(client.getSnapshot().outputs.total).toBe(30);
    await slide(client, 4);
    expect((await add()).status).toBe('committed');
    expect(client.getSnapshot()).toMatchObject({
      eventCount: 2, state: { count: 5, changed: true }, outputs: { total: 75 },
    });
    expect(nodes(client.getSnapshot().tree).find(n => n.type === 'Text')?.props)
      .toMatchObject({ content: '数量 5', color: 'primary' });
    await slide(client, 100);
    const before = client.getSnapshot();
    expect((await add()).status).toBe('rejected');
    expect(client.getSnapshot().tree).toBe(before.tree);
    expect(client.getSnapshot().eventCount).toBe(before.eventCount);
  } finally { client.dispose(); }
});

it('uses the validated event payload inside a JavaScript change callback', async () => {
  const program = compileSource([
    '```js live',
    'const [n, setN] = useState(0);',
    'const [edits, setEdits] = useState(0);',
    '```',
    '<Slider label="数量" value={n} onChange={v => { setN(v); setEdits(edits + 1); }} />',
    '<Value value={n * 2} />',
  ].join('\n'), 'input', 'legacy');
  const client = new RuntimeController('input', await createQuickJSEngine());
  try {
    expect((await client.apply(program)).status).toBe('committed');
    await slide(client, 12);
    expect(client.getSnapshot().state).toEqual({ n: 12, edits: 1 });
    expect(nodes(client.getSnapshot().tree).find(n => n.type === 'Value')?.props.value).toBe(24);
  } finally { client.dispose(); }
});

it('binds independent controls, a conditional output and a constant reset', async () => {
  const source = [
    '```js live',
    'const [count, setCount] = useState(2);',
    'const [extra, setExtra] = useState(false);',
    'const price = count * (extra ? 12 : 10);',
    '```',
    '<Slider label="数量" value={count} onChange={setCount} />',
    '<Switch label="加料" checked={extra} onChange={setExtra} />',
    '<Button label="重置" onClick={() => setCount(2)} />',
    '<Value value={price} unit="元" />',
  ].join('\n');
  const program = compileSource(source, 'bill', 'legacy');
  const [, toggle, reset] = program.bindings;
  const client = new RuntimeController('bill', await createQuickJSEngine());
  try {
    await client.apply(program);
    await slide(client, 3);
    expect(client.getSnapshot().outputs.price).toBe(30);
    expect((await client.dispatch({ type: 'check', nodeId: toggle.nodeId, eventId: toggle.eventId, value: true }, 1)).status).toBe('committed');
    expect(client.getSnapshot().outputs.price).toBe(36);
    expect((await client.dispatch({ type: 'click', nodeId: reset.nodeId, eventId: reset.eventId }, 1)).status).toBe('committed');
    expect(client.getSnapshot().outputs.price).toBe(24);
  } finally { client.dispose(); }
});

it.each(['unit', 'character', 'random', 'byte'] as const)('source → QuickJS (%s)', async mode => {
  const compiler = new SourceCompiler('demo', { protocol: 'legacy' });
  const client = new RuntimeController('demo', await createQuickJSEngine());
  const current = () => client.getSnapshot();
  const readings = () => nodes(current().tree).filter(n => n.type === 'Value').map(n => n.props.value);
  let identity: ProgramSnapshot['bindings'] | undefined;
  let edited = false;
  const publish = async ({ snapshot, diagnostic }: ReturnType<SourceCompiler['append']>) => {
    expect(diagnostic).toBeUndefined();
    if (!snapshot) return;
    expect(snapshot.version).toBe(current().version + 1);
    if (identity) expect(snapshot.bindings).toEqual(identity);
    if (snapshot.bindings.length) identity = snapshot.bindings;
    expect(await client.apply(snapshot)).toEqual({ status: 'committed' });
    if (edited) expect(current().state.s1).toBe(30);
    if (readings().length) expect(readings()).toEqual([86]);
    for (const node of nodes(current().tree)) {
      if (node.type === 'Markdown') expect(node.props.content).not.toMatch(/js live|useState|<Slider/);
    }
  };
  try {
    for (const [i, part] of temperatureParts.entries()) {
      for (const chunk of splitSource(part, mode)) await publish(compiler.append(chunk));
      if (i === 0) expect(current().state).toEqual({});
      if (i === 1) {
        expect(current().state.s1).toBe(20);
        await slide(client, 30);
        edited = true;
      }
      if (i === 2) expect(current().program?.source).toContain('* 1.8');
      if (i < 3) expect(readings()).toEqual([]);
    }
    await publish(compiler.finish());
    expect(compiler.source).toBe(temperature);
    expect({ ...current().program, version: 1 }).toEqual(compileSource(temperature, 'demo', 'legacy'));
    expect(readings()).toEqual([86]);
    for (const [input, result] of [[0, 32], [100, 212]]) {
      await slide(client, input);
      expect(readings()).toEqual([result]);
    }
  } finally { client.dispose(); }
});

it('retains the current input through a rejected candidate and repair', async () => {
  const compiler = new SourceCompiler('repair', { protocol: 'legacy' });
  const client = new RuntimeController('repair', await createQuickJSEngine());
  try {
    const initial = compiler.append(temperatureParts.slice(0, 2).join('')).snapshot!;
    await client.apply(initial);
    await slide(client, 30);
    const broken = compiler.append('```js live\nconst fahrenheit = s1 + );\n```\n');
    expect(broken.diagnostic?.line).toBeGreaterThan(1);
    expect(broken.snapshot).toBeUndefined();
    await slide(client, 35);
    const repaired = compiler.replace(temperature, true).snapshot!;
    expect(repaired.version).toBe(initial.version + 1);
    await client.apply(repaired);
    expect(client.getSnapshot().outputs.fahrenheit).toBe(95);
  } finally { client.dispose(); }
});

it('scales two ingredients and preserves surrounding prose', async () => {
  const client = new RuntimeController('recipe', await createQuickJSEngine());
  try {
    expect(await client.apply(compileSource(recipeSource, 'recipe', 'legacy'))).toEqual({ status: 'committed' });
    for (const servings of [6, 1, 12, 3]) {
      await slide(client, servings);
      const tree = nodes(client.getSnapshot().tree);
      expect(tree.filter(n => n.type === 'Markdown')).toHaveLength(2);
      expect(tree.filter(n => n.type === 'Value').map(n => n.props.value))
        .toEqual([servings * 50, servings * 60]);
    }
  } finally { client.dispose(); }
});

it('decodes split UTF-8 and treats fenced examples as prose', async () => {
  const compiler = new SourceCompiler('prose', { protocol: 'legacy' });
  for (const chunk of splitSource(proseSource, 'byte')) {
    const { snapshot, diagnostic } = compiler.append(chunk);
    expect(diagnostic).toBeUndefined();
    if (snapshot) expect(snapshot.bindings).toEqual([]);
  }
  expect(compiler.finish().diagnostic).toBeUndefined();
  expect(compiler.source).toBe(proseSource);
  const program = compileSource(proseSource, 'prose', 'legacy');
  expect(program.states).toEqual({});
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(nodes(controller.getSnapshot().tree).map(n => n.type)).toEqual(['Box', 'Markdown']);
  } finally {
    controller.dispose();
  }
});
