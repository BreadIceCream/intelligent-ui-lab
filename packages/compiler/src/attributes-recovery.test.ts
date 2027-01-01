import { BlockSourceParser } from '@iui/parser';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { repairAttributes } from './attributes-recovery';
import { compileSource, SourceCompiler, inspectPlan } from './index';

function wrap(protocol: ModelProtocol, jsx: string): string {
  const example = '🧪\n```jsx\n<Text content="样例" size="medium" />\n```';
  if (protocol === 'legacy') return `${example}\r\n${jsx}`;
  if (protocol === 'cfg') return `@@md\n${example}\n@@end\n@@jsx\n${jsx}\n@@end\n`;
  return JSON.stringify({ blocks: [{ md: example }, { jsx }] })
    .replace('🧪', '\\ud83e\\uddea').replace('large', 'l\\u0061rge');
}

describe.each(modelProtocols)('%s 的本地属性修复', protocol => {
  it('保留有效组件并用原文坐标重放别名、转换、省略和去重', () => {
    const source = wrap(protocol, [
      '<Grid columns="2" className="dashboard two-columns">',
      '  <Card border="false" border={"false"}>',
      '    <Badge content="🧪" size="large" tone="unknown" />',
      '    <CopyButton text="复制内容" icon="clipboard" size={"medium"} />',
      '  </Card>',
      '</Grid>',
    ].join('\n'));
    const compiler = new SourceCompiler('visuals', { recover: true, protocol });
    const result = compiler.replace(source, true);
    expect(result.diagnostic).toBeUndefined();
    expect(result.diagnostics).toBeUndefined();
    expect(compiler.source).toBe(source);
    expect(inspectPlan(result.snapshot!).root.children?.at(-1)).toMatchObject({
      type: 'Grid', props: { columns: 2 }, children: [{
        type: 'Card', props: { border: false }, children: [
          { type: 'Badge', props: { content: '🧪', size: 'lg', tone: 'neutral' } },
          { type: 'CopyButton', props: { text: '复制内容', size: 'md' } },
        ],
      }],
    });
    const repairs = result.repairs!;
    expect(repairs.map(repair => repair.code)).toEqual([
      'visual.literal', 'visual.unrecognized', 'visual.literal', 'visual.duplicate',
      'visual.alias', 'visual.omit', 'visual.omit', 'visual.alias',
    ]);
    expect(source.slice(repairs[4].start, repairs[4].end)).toBe(protocol === 'json' ? '\\"l\\u0061rge\\"' : '"large"');
    expect(repairs.map(({ line, column, start }) => {
      const lines = source.slice(0, start).split(/\r\n|[\r\n]/u);
      return [line, column, lines.length, lines.at(-1)!.length + 1];
    }).every(([line, column, originalLine, originalColumn]) => line === originalLine && column === originalColumn)).toBe(true);
    expect(() => compileSource(source, 'visuals', protocol)).toThrow();
    expect(new SourceCompiler('visuals', { protocol }).replace(source, true)).toMatchObject({ diagnostic: expect.anything() });
    const effective = applyRepairRecords(source, repairs);
    expect(effective).toContain('medium');
    expect(compileSource(effective, 'visuals', protocol)).toEqual(result.snapshot);
  });

  it('对权限、数据、表达式、冲突重复和未登记属性维持严格校验', () => {
    const unsupported = [
      '<CopyButton text="内容" disabled="false" />',
      '<CopyButton text="外部图标" icon="https://example.invalid/icon.svg" />',
      '<CopyButton text="图标路径" icon="../icon.svg" icon="../icon.svg" />',
      '<Link label="链接" href="javascript:alert(1)" />',
      '<Progress label="进度" value="20" />',
      '<Grid columns={1e309} />',
      '<Grid columns={-1e309} columns={-1e309} />',
      '<Text content="表达式" size={fetch("https://example.com")} />',
      '<Text content="冲突" size="other" size="md" />',
      '<Text content="未登记" testId="text" />',
      '<Text content="未知属性表达式" className={getClass()} />',
      '<Text content="未知属性的非法字符串" className="url(javascript:alert(1))" />',
      '<Text content="展开" {...{ size: "large" }} />',
      '<CopyButton text="重复数据" text="重复数据" />',
      '<Button label="事件" onClick="action" />',
    ];
    const source = wrap(protocol, ['<Box>', ...unsupported, '<Text content="保留" />', '</Box>'].join('\n'));
    const result = new SourceCompiler('strict', { recover: true, protocol }).replace(source, true);
    expect(result.diagnostics).toHaveLength(unsupported.length);
    expect(result.repairs).toBeUndefined();
    const box = inspectPlan(result.snapshot!).root.children?.at(-1);
    expect(box?.children).toHaveLength(1);
    expect(box?.children?.[0].props).toMatchObject({ content: '保留' });
    expect(result.snapshot?.bindings).toEqual([]);
    expect(result.snapshot?.outputs).toEqual([]);
  });

  it('超过 64 条时拒绝修复及发布快照', () => {
    const makeSource = (length: number) => wrap(protocol, ['<Box>', '<Text content="值" size="large" />'.repeat(length), '</Box>'].join('\n'));
    const compiler = new SourceCompiler('budget', { recover: true, protocol });
    const within = compiler.replace(makeSource(64), true);
    expect(within.repairs).toHaveLength(64);
    expect(within.snapshot).toBeDefined();
    const over = compiler.replace(makeSource(65), true);
    expect(over.diagnostic?.message).toContain('恢复上限');
    expect(over.repairs).toBeUndefined();
    expect(over.snapshot).toBeUndefined();
  });
});

it('重复解析 JSON 缓存时保留原始 AST 和区间', () => {
  const source = wrap('json', '<Text content="甲" size="large" />');
  const parser = new BlockSourceParser('json');
  const ast = parser.read(source, false);
  const before = structuredClone(ast);
  const first = repairAttributes(ast, source, 'json');
  expect(first.repairs).toHaveLength(1);
  expect(first.items).not.toEqual(before);
  expect(parser.read(source, true)).toEqual(before);
  expect(repairAttributes(ast, source, 'json').repairs).toEqual(first.repairs);
});
