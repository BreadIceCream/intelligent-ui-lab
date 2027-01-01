import { describe, expect, it } from 'vitest';
import { compileSource, SourceCompiler, inspectPlan } from './index';

const prefix = [
  '```js live',
  'const [rate, setRate] = useState(20);',
  '```',
  '<Box>',
  '  <Slider label="比例" value={rate} onChange={setRate} />',
  '',
].join('\n');
const invalid = [
  '  <Card>',
  '    <Button label="跳过" onClick={() => setRate(10)} />',
  '    <Text content={rate + "x"} />',
  '    <Unknown />',
  '  </Card>',
  '  <Progress label="超限"',
  '    value={101} />',
  '',
].join('\n');
const suffix = '  <BarChart label="对比" labels={["甲","乙"]} values={[64, rate]} />\n</Box>';

describe('recovering model stream', () => {
  it('skips only the offending siblings without disturbing keys, bindings or source locations', () => {
    const compiler = new SourceCompiler('abc', { recover: true, protocol: 'legacy' });
    const first = compiler.append(prefix).snapshot!;
    const problem = compiler.append(invalid);
    expect(problem.diagnostics).toEqual([
      expect.objectContaining({ stage: 'compile', line: 9, column: 5 }),
      expect.objectContaining({ stage: 'validate', line: 12, column: 5 }),
    ]);
    const next = compiler.append(suffix);
    expect(next.diagnostics).toBeUndefined();
    expect(inspectPlan(next.snapshot!).root.children?.[0].children?.map(n => n.type)).toEqual(['Slider', 'Card', 'BarChart']);
    expect(inspectPlan(next.snapshot!).root.children?.[0].children?.[1].children?.map(n => n.type)).toEqual(['Button', 'Text']);
    expect(next.snapshot?.bindings[0]).toEqual(first.bindings[0]);
    expect(compiler.finish()).toEqual({});
    expect(compiler.source).toBe(prefix + invalid + suffix);
    expect(() => compileSource(compiler.source, 'abc', 'legacy')).toThrow(/未知组件/);
  });

  it('does not publish actions or output expressions from an invalid element', () => {
    const compiler = new SourceCompiler('abc', { recover: true, protocol: 'legacy' });
    const bad = '<Box bad><Button label="丢弃" onClick={() => setRate(8)} /></Box>\n' +
      '<Progress label="" value={rate + 1} size="nonsense" />\n';
    const result = compiler.append(prefix + bad + suffix);
    expect(result.diagnostics).toHaveLength(2);
    expect(result.snapshot?.bindings).toHaveLength(1);
    expect(result.snapshot?.outputs).toHaveLength(1);
    expect(inspectPlan(result.snapshot!).targets).toHaveLength(2);
    expect(inspectPlan(result.snapshot!).root.children?.[0].children?.map(n => n.type)).toEqual(['Slider','BarChart']);
  });

  it('keeps diagnostics stable for character streaming and resets exclusions for a corrected source', () => {
    const source = '<Box>\r\n  <Invalid /><Invalid />\r\n<Text content="保留" />\r\n</Box>';
    const compiler = new SourceCompiler('abc', { recover: true, protocol: 'legacy' });
    const errors = [...source].flatMap(c => compiler.append(c).diagnostics ?? []);
    expect(errors.map(e => [e.line, e.column])).toEqual([[2, 3], [2, 14]]);
    expect(compiler.finish()).toEqual({});
    const fixed = compiler.replace(source.replaceAll('Invalid', 'Divider'), true);
    expect(inspectPlan(fixed.snapshot!).root.children?.[0].children?.map(n => n.type)).toEqual(['Divider', 'Divider', 'Text']);
  });

  it('keeps malformed source, global code and resource errors fatal', () => {
    const compiler = new SourceCompiler('abc', { recover: true, protocol: 'legacy' });
    expect(compiler.replace('<Box>\n  <Text content={1+} />\n</Box>', true).diagnostic)
      .toMatchObject({ stage: 'parse', line: 2, column: expect.any(Number) });
    expect(compiler.replace('```js live\nconst x = fetch("x");\n```\n<Text content="后续" />', true).diagnostic)
      .toMatchObject({ stage: 'compile', line: 2 });
    expect(compiler.replace('<Box>'.repeat(64) + '</Box>'.repeat(64), true).diagnostic).toBeDefined();
    expect(compiler.replace('大'.repeat(22000), true).diagnostic?.stage).toBe('input');
    expect(compiler.replace('<Unknown />\n'.repeat(17), true).diagnostic?.message).toContain('恢复上限');
  });
});
