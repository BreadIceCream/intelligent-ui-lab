import { BlockSourceParser, parseSource } from '@iui/parser';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it, vi } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { isolateDependencies } from './dependencies';
import { ScriptScope } from './expression';
import { compileSource, SourceCompiler } from './index';

type Block = { kind: 'js' | 'jsx'; content: string };

function source(protocol: ModelProtocol, ...blocks: Block[]): string {
  if (protocol === 'json') return JSON.stringify({ blocks: blocks.map(({ kind, content }) => ({ [kind]: content })) });
  if (protocol === 'cfg') return blocks.map(({ kind, content }) => `@@${kind}\n${content}\n@@end\n`).join('');
  return blocks.map(({ kind, content }) => kind === 'js' ? `\`\`\`js live\n${content}\n\`\`\`` : content).join('\n');
}

function isolate(text: string, protocol: ModelProtocol) {
  const items = protocol === 'legacy' ? parseSource(text, true, true) : new BlockSourceParser(protocol, true).read(text, true);
  return isolateDependencies(items, text, protocol);
}

describe.each(modelProtocols)('%s 脚本依赖隔离', protocol => {
  it('跟踪顶层状态、同一 const 中的独立声明以及跨块自由引用', async () => {
    const declaration = 'const cost = jobs * 单价, duration = jobs * 3;';
    const blocks: Block[] = [
      { kind: 'js', content: ['const [jobs, setJobs] = useState(2);', declaration].join('\n') },
      { kind: 'js', content: [
        'function bill(fee) { return cost + fee; }',
        'const balance = 100 - bill(1);',
        'function calculate({ 单价 }) { const cost = 1; return duration + 单价 + cost; }',
        'const valid = calculate({ 单价: 1 });',
      ].join('\n') },
      { kind: 'jsx', content: [
        '<Box>',
        '<Slider label="任务数" value={jobs} onChange={setJobs} />',
        '<Value value={cost} />',
        '<Value value={balance} />',
        '<Value value={valid} />',
        '</Box>',
      ].join('\n') },
    ];
    const text = source(protocol, ...blocks);
    const processed = isolate(text, protocol);
    expect(processed.discardedChecks).toBeGreaterThan(0);
    expect(processed.issues).toMatchObject([
      { kind: 'missing', source: declaration, provides: ['cost'], reads: ['jobs', '单价'], missing: ['单价'] },
      { kind: 'blocked', source: 'function bill(fee) { return cost + fee; }', provides: ['bill'], reads: ['cost'], missing: ['cost'] },
      { kind: 'blocked', source: 'const balance = 100 - bill(1);', provides: ['balance'], reads: ['bill'], missing: ['bill'] },
    ]);
    const missing = processed.issues[0];
    expect(text.slice(missing.start, missing.end)).toBe(declaration);
    const missingIndex = text.indexOf('单价');
    expect(missing.line).toBe(text.slice(0, missingIndex).split('\n').length);
    expect(missing.column).toBe(missingIndex - text.lastIndexOf('\n', missingIndex));
    expect(() => compileSource(text, 'charges', protocol)).toThrow(/已声明/);

    const compiler = new SourceCompiler('charges', { protocol, recover: true });
    const partial = compiler.replace(text, true).snapshot!;
    expect(partial.root.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Value']);
    const controller = new RuntimeController('charges', await createQuickJSEngine());
    try {
      await expect(controller.apply(partial)).resolves.toEqual({ status: 'committed' });
      const { nodeId, eventId } = partial.bindings[0];
      await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 5 }, partial.version))
        .resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().outputs).toEqual({ valid: 17 });

      const fixed = source(protocol, ...blocks.map((block, index) => index === 0
        ? { ...block, content: `const 单价 = 4;\n${block.content}` }
        : block));
      const restored = compiler.replace(fixed, true).snapshot!;
      expect(compiler.issues).toEqual([]);
      expect(restored.bindings[0]).toEqual(partial.bindings[0]);
      await expect(controller.apply(restored)).resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot()).toMatchObject({
        state: { jobs: 5 }, outputs: { cost: 20, balance: 79, valid: 17 },
      });
    } finally {
      controller.dispose();
    }
  });

  it('隔离不可用的数据运算及传递依赖，保留同一语句中的独立计算和交互', async () => {
    const declaration = 'const bad = [1, 2].unavailable(1), duration = jobs * 3;';
    const text = source(protocol,
      { kind: 'js', content: `const [jobs, setJobs] = useState(2);\n${declaration}` },
      { kind: 'js', content: 'const fee = bad + 1; const balance = 100 - fee;' },
      { kind: 'jsx', content: '<Box><Slider label="任务数" value={jobs} onChange={setJobs} /><Value value={balance} /><Value value={duration} /></Box>' },
    );
    expect(() => compileSource(text, 'native-data', protocol)).toThrow();
    const processed = isolate(text, protocol);
    expect(processed.discardedChecks).toBeGreaterThan(0);
    expect(processed.issues).toMatchObject([
      { kind: 'unsupported', source: declaration, provides: ['bad'], reads: [], missing: [] },
      { kind: 'blocked', provides: ['fee'], reads: ['bad'], missing: ['bad'] },
      { kind: 'blocked', provides: ['balance'], reads: ['fee'], missing: ['fee'] },
    ]);
    const [issue] = processed.issues;
    const start = text.indexOf('unavailable');
    expect(issue.line).toBe(text.slice(0, start).split('\n').length);
    expect(issue.column).toBe(start - text.lastIndexOf('\n', start));

    const result = new SourceCompiler('native-data', { protocol, recover: true }).replace(text, true);
    expect(result.diagnostic).toBeUndefined();
    const snapshot = result.snapshot!;
    expect(snapshot.root.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Value']);
    const controller = new RuntimeController('native-data', await createQuickJSEngine());
    try {
      await expect(controller.apply(snapshot)).resolves.toEqual({ status: 'committed' });
      const { nodeId, eventId } = snapshot.bindings[0];
      await expect(controller.dispatch({ type: 'change', nodeId, eventId, value: 5 }, snapshot.version))
        .resolves.toEqual({ status: 'committed' });
      expect(controller.getSnapshot().outputs).toEqual({ duration: 15 });
    } finally {
      controller.dispose();
    }
  });
});

it('将整条语句的 JSON 原文范围正确解码，保留字符串及换行转义', () => {
  const broken = 'const label = "费用" +\n  unavailable;';
  const text = source('json', { kind: 'js', content: broken + '\nconst status = "可用";' });
  const [issue] = isolate(text, 'json').issues;
  expect(issue).toMatchObject({ source: broken, line: 1, column: text.indexOf('unavailable') + 1 });
  expect(text.slice(issue.start, issue.end)).toBe(JSON.stringify(broken).slice(1, -1));
});

it('保留先声明再引用的规则，不为向后引用重排声明', () => {
  const text = source('cfg', { kind: 'js', content: 'const early = late, late = 4; const valid = late * 2;' },
    { kind: 'jsx', content: '<Value value={valid} />' });
  const processed = isolate(text, 'cfg');
  expect(processed.issues).toMatchObject([{ kind: 'missing', provides: ['early'], missing: ['late'] }]);
  expect(new SourceCompiler('order', { protocol: 'cfg', recover: true }).replace(text, true).snapshot?.outputs).toEqual(['valid']);
});

it('将回调中的不可用运算归到外层声明，并定位 JSON 转义后的成员名', () => {
  const text = String.raw`{"blocks":[{"js":"const bad = [1, 2].map(n => [n].\u0075navailable(1)); const good = 3;"},{"jsx":"<Value value={good} />"}]}`;
  const { issues } = isolate(text, 'json');
  expect(issues).toMatchObject([{
    kind: 'unsupported', provides: ['bad'], reads: [], missing: [], line: 1, column: text.indexOf('\\u0075') + 1,
    source: 'const bad = [1, 2].map(n => [n].unavailable(1));',
  }]);
  const result = new SourceCompiler('callback', { protocol: 'json', recover: true }).replace(text, true);
  expect(result.snapshot?.outputs).toEqual(['good']);
});

it('已知数据方法的有效调用无需额外审计', () => {
  const text = source('cfg', { kind: 'js', content: 'const cleaned = ["  数据  "].map(s => s.trim());' });
  const audit = vi.spyOn(ScriptScope.prototype, 'add');
  try {
    expect(isolate(text, 'cfg').issues).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  } finally {
    audit.mockRestore();
  }
});

it('已知数据方法的不可用参数形式仍进入审计与隔离', () => {
  const text = source('cfg', { kind: 'js', content: 'const bad = [1, 2].reduce((sum, n) => sum + n); const good = 3;' });
  expect(isolate(text, 'cfg').issues).toMatchObject([{ kind: 'unsupported', provides: ['bad'] }]);
});

it.each([
  ['missing + fetch("example.invalid")', '调用仅支持'],
  ['missing + window.document.cookie', '已声明的值'],
  ['missing + ({ x: 1 }).constructor', '禁止读取'],
  ['missing + ({ x: 1 })[field]', '只允许静态字段名'],
  ['missing + (count = 1)', '不支持此 JavaScript 表达式'],
  ['missing + notDeclared()', '调用仅支持'],
])('即使同一声明中存在缺名，也全局拒绝 %s', (expression, message) => {
  const text = source('cfg', { kind: 'js', content: `const failed = ${expression}; const valid = 3;` },
    { kind: 'jsx', content: '<Value value={valid} />' });
  const result = new SourceCompiler('permission', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain(message);
});

it.each([
  ['const bad = [globalThis].unavailable(1);', '已声明的值'],
  ['const bad = [1].unavailable(fetch("example.invalid"));', '调用仅支持'],
  ['const bad = [1].map(n => [n].unavailable(window.x));', '已声明的值'],
  ['const bad = [1].unavailable(1) + ({}).constructor;', '禁止读取'],
  ['const bad = [1].unavailable(1), unused = fetch("example.invalid");', '调用仅支持'],
  ['const bad = [1].unavailable(1); const unused = notDeclared();', '调用仅支持'],
])('不可用运算不能隐藏同一或独立声明中的权限错误', (content, message) => {
  const text = source('cfg', { kind: 'js', content: `${content}\nconst valid = 3;` },
    { kind: 'jsx', content: '<Value value={valid} />' });
  const result = new SourceCompiler('permission', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostics).toBeUndefined();
  expect(result.diagnostic?.message).toContain(message);
});

it('从 JSX 编译预算扣除被剔除声明已经使用的检查数', () => {
  const content = `const bad = [missing,${'0,'.repeat(8180)}0];`;
  const chart = '<Value value={(1 + 2) * (3 + 4) + (5 + 6) * (7 + 8)} />';
  const text = source('cfg', { kind: 'js', content }, { kind: 'jsx', content: chart });
  const result = new SourceCompiler('cost', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain('8192');
});

it('不可用数据运算的接收者仍消耗编译预算', () => {
  const content = `const bad = [${'0,'.repeat(8180)}0].unavailable(1);`;
  const chart = '<Value value={(1 + 2) * (3 + 4) + (5 + 6) * (7 + 8)} />';
  const text = source('cfg', { kind: 'js', content }, { kind: 'jsx', content: chart });
  expect(isolate(text, 'cfg').discardedChecks).toBeGreaterThan(8180);
  const result = new SourceCompiler('cost', { protocol: 'cfg', recover: true }).replace(text, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic?.message).toContain('8192');
});
