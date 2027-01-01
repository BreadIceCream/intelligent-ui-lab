import { validateProgram } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { CompileError, compileSource, SourceCompiler, inspectPlan } from './index';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';

const js = (...lines: string[]) => ['```js live', ...lines, '```'].join('\n');
const setup = js('const [n, setN] = useState(2);');
const slider = '<Slider label="数量" value={n} onChange={setN} />';

describe('Markdown + JavaScript + JSX', () => {
  it('orders markdown, declarations, event targets and nested JSX', async () => {
    const source = [
      '# 表单', setup, '<Grid columns={2}>', slider,
      '<Text>数量 {n}</Text>', '<Button onClick={() => setN(n+1)}>增加</Button>',
      '<Value value={n * 2} precision={0} />', '</Grid>', '说明。',
    ].join('\n');
    const p = compileSource(source, 'demo', 'legacy');
    expect(validateProgram(p).ok).toBe(true);
    expect(p.states).toEqual({ n: 2 });
    const engine = await createQuickJSEngine();
    try {
      await expect(engine.evaluate(p.source, p.states, [...p.outputs, '$ui'], { ...p.collections, $ui: 'ui' }))
        .resolves.toMatchObject({ $ui: { type: 'Box', children: [
          { type: 'Markdown' }, { type: 'Grid', children: [
            { type: 'Slider', props: { value: 2 } }, { type: 'Text', props: { content: '数量 2' } },
            { type: 'Button' }, { type: 'Value', props: { value: 4 } },
          ] }, { type: 'Markdown' },
        ] } });
    } finally { engine.dispose(); }
    expect(p.bindings).toMatchObject([
      { nodeId: 'n3', eventId: 'e1', state: 'n' },
      { nodeId: 'n5', eventId: 'e2', state: 'n', action: { writes: ['n'] } },
    ]);
    expect(p.outputs).toHaveLength(2);
  });

  it('preserves ordinary examples including the retired DSL', () => {
    for (const language of ['js', 'javascript', 'jsx', 'iui']) {
      const input = ['```' + language, 'throw Error("example")', '<Button />', '```'].join('\n');
      const result = compileSource(input, 'demo', 'legacy');
      expect(inspectPlan(result).root.children).toMatchObject([{ type: 'Markdown', props: { content: input } }]);
      expect(result.bindings).toEqual([]);
    }
  });

  it.each([
    '<Canvas />', '<Text content="text" unknown />', '<Box {...attrs} />', '<Text content="text" weight="heavy" />',
    '<Slider label="数量" value={n} onChange={other} />',
    '<Slider label="越界" max={1} value={n} onChange={setN} />', '<Slider label="数量" value={2} onChange={setN} />',
    '<Value value={misspelled} />', '<Value value={n} fallback={2} />', '<Value source="n1" />',
    '<Value value={1} value={2} />', '<Heading content="标题">重复内容</Heading>',
    '<Text>未闭合', '<Box></Card>', '<Box>', '<Text><Box /></Text>', '<A.B />',
    '<Button onClick={() => fetch("bad")}>按钮</Button>', '<Input value={n} onChange={setN} label="类型" />',
    '<Slider label="数量" value={n} onChange={setN} min={n} />',
  ])('rejects %s with source position', line => {
    try {
      compileSource(setup + '\n' + line, 'demo', 'legacy');
      expect.fail('should reject');
    } catch (error) {
      expect(error).toBeInstanceOf(CompileError);
      expect(error).toMatchObject({ line: 4 });
    }
  });

  it.each([
    { jsx: '<Button label="重置" onClick="literal" />', event: { type: 'click' } as const },
    { jsx: '<Slider label="数量" value={n} onChange={n} />', event: { type: 'change', value: 5 } as const },
  ])('rejects non-callable event handlers when the event runs', async ({ jsx, event }) => {
    const program = compileSource(setup + '\n' + jsx, 'demo', 'legacy');
    const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
    try {
      expect(await runtime.apply(program)).toEqual({ status: 'committed' });
      const before = runtime.getSnapshot();
      const { nodeId, eventId } = program.bindings[0];
      expect(await runtime.dispatch({ ...event, nodeId, eventId }, program.version)).toMatchObject({
        status: 'rejected', diagnostic: { phase: 'evaluation' },
      });
      expect(runtime.getSnapshot().tree).toBe(before.tree);
      expect(runtime.getSnapshot().state).toBe(before.state);
      expect(runtime.getSnapshot().eventCount).toBe(0);
    } finally { runtime.dispose(); }
  });

  it('commits a no-op callback without changing state', async () => {
    const program = compileSource(setup + '\n<Button onClick={() => 1}>按钮</Button>', 'demo', 'legacy');
    const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
    try {
      expect(await runtime.apply(program)).toEqual({ status: 'committed' });
      const { nodeId, eventId } = program.bindings[0];
      expect(await runtime.dispatch({ type: 'click', nodeId, eventId }, program.version)).toEqual({ status: 'committed' });
      expect(runtime.getSnapshot()).toMatchObject({ eventCount: 1, state: { n: 2 } });
    } finally { runtime.dispose(); }
  });

  it.each([
    'process.exit()', 'window.document', 'globalThis', 'fetch("no")', 'import("x")', 'eval("x")',
    'n.constructor', 'n["constructor"]', 'n = 1', 'n++', 'new Date()', 'unknown + 1',
    'Math.random()', 'useState(3)', '() => document.cookie',
  ])('rejects forbidden JS %s statically', expr => {
    const code = js('const [n, setN] = useState(2);', 'const result = ' + expr + ';');
    expect(() => compileSource(code, 'demo', 'legacy')).toThrow(CompileError);
  });

  it('permits local native numeric sentinels but never commits non-finite output', async () => {
    const controller = new RuntimeController('finite', await createQuickJSEngine());
    try {
      const declarations = js('const bound = 1e309;');
      const program = compileSource(declarations + '\n<Value value={Math.min(bound, 4)} />', 'finite', 'legacy');
      expect(await controller.apply(program)).toEqual({ status: 'committed' });
      const before = controller.getSnapshot().tree;
      const invalid = compileSource(declarations + '\n<Value value={bound} />', 'finite', 'legacy');
      expect(await controller.apply({ ...invalid, version: 2 })).toMatchObject({ status: 'rejected' });
      expect(controller.getSnapshot().tree).toBe(before);
      expect(controller.getSnapshot().version).toBe(1);
    } finally { controller.dispose(); }
  });

  it('statically compiles calculations without running them', () => {
    const p = compileSource([js('const result = 1 / 0;'), '<Value value={result} />'].join('\n'), 'demo', 'legacy');
    expect(p.source).toContain('/ 0');
    expect(p.outputs).toEqual(['result']);
  });

  it('checks actual program bindings across blocks and allows repeated loop-local bindings', () => {
    const loop = js('for (let i = 0; i < 2; i++) {}');
    expect(() => compileSource([loop, loop].join('\n'), 'loop', 'legacy')).not.toThrow();
    expect(() => compileSource([setup, js('for (var n = 0; n < 2; n++) {}')].join('\n'), 'loop', 'legacy'))
      .toThrow('同一作用域不能重复声明变量');
  });

  it('rejects duplicate state and invalid hook shapes', () => {
    for (const line of ['const [n, reset] = useState(1);', 'const [obj, set] = useState({ value: null });',
      'const [other, setN] = useState(false);', 'if (n) useState(3);']) {
      expect(() => compileSource(setup + '\n' + js(line), 'demo', 'legacy')).toThrow(CompileError);
    }
  });

  it('limits raw UTF-8 and depth before publication', () => {
    const within = '温'.repeat(21845) + 'a';
    expect(inspectPlan(compileSource(within, 'demo', 'legacy')).root.children).toHaveLength(1);
    expect(() => compileSource('\n' + within, 'demo', 'legacy')).toThrow(expect.objectContaining({ stage: 'input', line: 2 }));
    expect(inspectPlan(compileSource('<Box>'.repeat(63) + '</Box>'.repeat(63), 'demo', 'legacy')).root.children).toHaveLength(1);
    expect(() => compileSource('<Box>'.repeat(64) + '</Box>'.repeat(64), 'demo', 'legacy')).toThrow(CompileError);
  });
});

describe('SourceCompiler', () => {
  it('buffers live code and incomplete attributes while keeping open containers and identity', () => {
    const c = new SourceCompiler('demo', { protocol: 'legacy' });
    const start = '```js live\r\nconst [n, setN] = useState(';
    expect(c.append(start)).toEqual({});
    const next = '2);\r\n```\r\n<Box>\r\n<Slider label="';
    const partial = c.append(next).snapshot!;
    expect(partial.states).toEqual({ n: 2 });
    expect(inspectPlan(partial).root.children).toEqual([{ id: 'n1', type: 'Box', props: {}, children: [] }]);
    expect(c.source).toBe(start + next);
    const p = c.append('数量" value={n} onChange={setN} />\n').snapshot!;
    expect(p.bindings).toEqual([{ nodeId: 'n2', state: 'n', eventId: 'e1' }]);
    expect(c.append('<Value value={n * ')).toEqual({});
    const full = c.append('2} />\n</Box>\n').snapshot!;
    expect(full.bindings).toEqual(p.bindings);
    expect(c.finish()).toEqual({});
    expect({ ...full, version: 1 }).toEqual(compileSource(c.source, 'demo', 'legacy'));
  });

  it('rejects invalid code, keeps last payload and repairs without consuming a version', () => {
    const c = new SourceCompiler('demo', { protocol: 'legacy' });
    const initial = setup + '\n' + slider + '\n';
    expect(c.append(initial).snapshot?.version).toBe(1);
    expect(c.append(js('const result = n + );') + '\n').diagnostic?.line).toBe(6);
    expect(c.replace(initial)).toEqual({});
    expect(c.replace(initial + '<Value value={n} />', true).snapshot?.version).toBe(2);
    const previous = c.source;
    expect(c.append('中'.repeat(22000)).diagnostic?.stage).toBe('input');
    expect(c.source).toBe(previous);
  });

  it('keeps the deduplication baseline private and handles empty updates', () => {
    const c = new SourceCompiler('demo', { protocol: 'legacy' });
    const source = setup + '\n' + slider + '\n';
    const first = c.append(source).snapshot!;
    first.states.n = 99;
    expect(c.replace(source, true)).toEqual({});
    expect(c.append('')).toEqual({});
  });
});
