import { expect, it } from 'vitest';
import { compileSource, SourceCompiler } from '../packages/compiler/src';
import { applyRepairRecords, modelProtocols } from '../packages/protocol/src';
import { RuntimeController } from '../packages/runtime/src';
import { createQuickJSEngine } from '../packages/runtime/src/quickjs';
import { encodeExample } from '../apps/server/src/model/formats';

it.each(modelProtocols)('%s 本地语法与外观修复按原文排序，重编和交互结果一致', async protocol => {
  const raw = encodeExample(protocol, [
    { kind: 'md', body: '👋 数量' },
    { kind: 'js', body: 'const [n, setN] = useState(20);' },
    { kind: 'jsx', body: '<Slider label="数量" value={n} onChange={setN} tone="sparkle" />' },
    { kind: 'js', body: 'const price=n*3;\nconst rows=[[`${n} 件"]];' },
    { kind: 'jsx', body: '<Table caption="明细" columns={["数量"]} rows={rows}/>' },
    { kind: 'jsx', body: '<Value value={price} tone="sparkle"/>' },
  ]);
  const id = 'recover-data';
  expect(() => compileSource(raw, id, protocol)).toThrow();
  const compiler = new SourceCompiler(id, { protocol, recover: true });
  const result = compiler.replace(raw, true);
  expect(result.diagnostic).toBeUndefined();
  expect(result.diagnostics).toBeUndefined();
  expect(compiler.hasUnresolvedErrors).toBe(false);
  expect(compiler.repairTargets(true)).toEqual([]);
  expect(result.repairs?.map(r => [r.method, r.code])).toEqual([
    ['local', 'visual.omit'], ['local', 'syntax.template-delimiter'], ['local', 'visual.omit'],
  ]);
  const effective = applyRepairRecords(raw, result.repairs!);
  expect(effective).toContain('`${n} 件`');
  expect(effective).not.toContain('sparkle');
  expect(compileSource(effective, id, protocol)).toEqual(result.snapshot);
  const runtime = new RuntimeController(id, await createQuickJSEngine());
  try {
    const program = result.snapshot!;
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const { nodeId, eventId } = program.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 30 }, program.version))
      .toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.slice(-2)).toMatchObject([
      { type: 'Table', props: { rows: [['30 件']] } }, { type: 'Value', props: { value: 90 } },
    ]);
  } finally { runtime.dispose(); }
});

it.each(modelProtocols)('%s 模板引号可更正也不能发布未授权程序', protocol => {
  const raw = encodeExample(protocol, [
    { kind: 'js', body: 'const text=`${globalThis.name} 条";' },
    { kind: 'jsx', body: '<Text content={text}/>' },
  ]);
  const result = new SourceCompiler('denied', { protocol, recover: true }).replace(raw, true);
  expect(result.snapshot).toBeUndefined();
  expect(result.diagnostic).toMatchObject({ stage: 'compile' });
  expect(result.suspended).toBeUndefined();
});
