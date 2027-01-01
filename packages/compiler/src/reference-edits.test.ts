import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { compileSource, makeModelRecord, SourceCompiler } from './index';
import { createQuickJSEngine } from '../../runtime/src/quickjs';

const setup = 'const [memory,setMemory] = useState(true); const [rank,setRank] = useState(false);';
function block(protocol: ModelProtocol, js: string) {
  return protocol === 'json' ? JSON.stringify({ js })
    : protocol === 'cfg' ? '@@js\n' + js + '\n@@end\n' : '```js live\r\n' + js + '\r\n```\r\n';
}
function inspect(protocol: ModelProtocol, expr: string, state = setup) {
  const script = 'const config = ' + expr + ';';
  const view = '<CopyButton text={config} label="复制"/>';
  const pre = block(protocol, state);
  const js = block(protocol, script);
  const start = protocol === 'json'
    ? '{"blocks":[' + pre + ',' + js.replaceAll('记忆', '\\u8bb0\\u5fc6')
    : pre + js;
  const raw = start + (protocol === 'json' ? ',' + JSON.stringify({ jsx: view }) + ']}'
    : protocol === 'cfg' ? '@@jsx\n' + view + '\n@@end\n' : view + '\r\n');
  const compiler = new SourceCompiler('edits', { protocol, recover: true });
  compiler.append(start);
  return { compiler, start, raw };
}

describe.each(modelProtocols)('%s scoped repairs', protocol => {
  it.each([
    'JSON.stringify({记忆})',
    'JSON.stringify([{记忆}])',
    'memory ? JSON.stringify({记忆}) : ""',
    'JSON.stringify([true].map(flag => ({flag, 记忆})))',
  ])('repairs the actual read regardless of wrapper %s', expression => {
    const { compiler, raw } = inspect(protocol, expression);
    if (expression.includes('map(')) expect(compiler.repairTargets(false)).toEqual([]);
    compiler.replace(raw, true);
    const [target] = compiler.repairTargets(true);
    expect(target?.input).toMatchObject({ kind: 'reference', source: '记忆', available: ['memory', 'rank'] });
    const record = makeModelRecord(target, 'memory', protocol)!;
    const effective = applyRepairRecords(raw, [record]);
    expect(effective).toContain('记忆: memory');
    expect(() => compileSource(effective, 'edits', protocol)).not.toThrow();
  });

  it.each([
    '(() => ({记忆,memory}))()',
    '(function(){ return {记忆,memory}; })()',
    'new Map([["config", {记忆,memory}]]).get("config")',
    '[...[{记忆,memory}]][0]',
    '[...new Set([{记忆,memory}])][0]',
    '[{记忆,memory}].at(0)',
    '({config:{记忆,memory}, read: () => ({记忆: memory})}).read()',
  ])('区分静态字段与外层容器的用途 %s', async expression => {
    const { compiler, raw } = inspect(protocol, `JSON.stringify(${expression})`);
    expect(() => compileSource(raw, 'edits', protocol)).toThrow(/已声明/);
    compiler.replace(raw, true);
    const [target] = compiler.repairTargets(true);
    expect(target?.input).toMatchObject({ kind: 'properties', source: '记忆,memory', required: ['memory'] });
    const edit = makeModelRecord(target, '记忆: memory', protocol)!;
    const effective = applyRepairRecords(raw, [edit]);
    const program = compileSource(effective, 'edits', protocol);
    const engine = await createQuickJSEngine();
    try {
      const values = await engine.evaluate(
        program.source, { memory: false, rank: true }, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' },
      );
      expect(JSON.parse(values.config as string)).toEqual({ 记忆: false });
    } finally { engine.dispose(); }
  });

  it('不凭立即调用推断执行时机，按读取处的可见绑定授权', () => {
    const { compiler, raw } = inspect(protocol, '((memory) => JSON.stringify({记忆}))(false)');
    expect(compiler.repairTargets(false)).toHaveLength(0);
    compiler.replace(raw, true);
    expect(compiler.repairTargets(true)[0]?.input.available).toEqual(['rank']);
  });

  it('merges the shorthand pair without exposing unrelated values or adding an alias', async () => {
    const { compiler, raw, start } = inspect(protocol,
      'JSON.stringify({实验名: "private-value😀", 记忆, memory, 排序:rank})');
    const [target] = compiler.repairTargets(false);
    expect(target?.input).toMatchObject({ kind: 'properties', required: ['memory'],
      context: { before: '实验名', after: '排序' } });
    expect(JSON.stringify(target.input)).not.toMatch(/private-value|setMemory|JSON\.stringify|useState/);
    expect(start.slice(target.start, target.end)).toBe(protocol === 'json' ? '\\u8bb0\\u5fc6, memory' : '记忆, memory');
    const record = makeModelRecord(target, '记忆:memory', protocol)!;
    expect(record.code).toBe('model.properties');
    const effective = applyRepairRecords(raw, [record]);
    const program = compileSource(effective, 'edits', protocol);
    const engine = await createQuickJSEngine();
    try {
      for (const memory of [true, false]) {
        const values = await engine.evaluate(
          program.source, { memory, rank: false }, [...program.outputs, '$ui'], { ...program.collections, $ui: 'ui' },
        );
        expect(JSON.parse(values.config as string)).toEqual({ 实验名: 'private-value😀', 记忆: memory, 排序: false });
      }
    } finally { engine.dispose(); }
    for (const edit of ['记忆: memory, memory', '记忆: rank', 'memory', '其他:memory', '记忆: true',
      '记忆: setMemory', '记忆: memory()', '记忆: (rank = memory)', '记忆: memory /* comment */',
      '记忆: memory, 排序:rank', '记忆: memory}; const x = {a: memory', '记忆: memory,', '记忆: memory || rank']) {
      expect(makeModelRecord(target, edit, protocol), edit).toBeUndefined();
    }
  });

  it('retains the adjacent shorthand when the intended value is a different binding', () => {
    const { compiler } = inspect(protocol, 'JSON.stringify({记忆, rank})');
    const [target] = compiler.repairTargets(false);
    expect(makeModelRecord(target, '记忆: memory, rank', protocol)).toBeDefined();
    for (const edit of ['记忆:memory', '记忆:rank, rank', '记忆:memory, rank:memory']) {
      expect(makeModelRecord(target, edit, protocol)).toBeUndefined();
    }
  });

  it('separates disjoint ranges without disclosing the value in between', () => {
    const { compiler } = inspect(protocol, 'JSON.stringify({记忆, 标题: "private-gap", 重排})');
    const targets = compiler.repairTargets(false);
    expect(targets.map(t => t.input.source)).toEqual(['记忆', '重排']);
    expect(targets[0].group).toBeDefined();
    expect(targets[1].group).toBe(targets[0].group);
    expect(JSON.stringify(targets.map(t => t.input))).not.toContain('private-gap');
  });

  it('validates related shorthand fields as a single atomic edit', () => {
    const { compiler, raw } = inspect(protocol, 'JSON.stringify({记忆, 重排})');
    const targets = compiler.repairTargets(false);
    expect(targets).toHaveLength(1);
    const [target] = targets;
    expect(target.input.kind).toBe('properties');
    const good = makeModelRecord(target, '记忆: memory, 重排: rank', protocol)!;
    expect(() => compileSource(applyRepairRecords(raw, [good]), 'edits', protocol)).not.toThrow();
    for (const edit of ['记忆: memory', '记忆: memory, 重排: invalid', '记忆:memory, 重排:memory', '重排:rank, 记忆:memory',
      '记忆:memory, 记忆:rank', '记忆:memory, ...rank', '记忆:memory, [重排]:rank']) {
      expect(makeModelRecord(target, edit, protocol), edit).toBeUndefined();
    }
  });
});

it('keeps the known adjacent binding even outside the ordinary name budget', () => {
  const extra = Array.from({ length: 32 }, (_, i) => `const [v${i},setV${i}]=useState(true);`).join('');
  const { compiler } = inspect('cfg', 'JSON.stringify({记忆,memory})', extra + setup);
  const [target] = compiler.repairTargets(false);
  expect(target.input).toMatchObject({ kind: 'properties', required: ['memory'] });
  expect(target.input.available).toHaveLength(32);
  expect(target.input.available).toContain('memory');
  expect(makeModelRecord(target, '记忆:memory', 'cfg')).toBeDefined();
});

it('excludes shadowed states and defers callback reads until completion', () => {
  const { compiler } = inspect('cfg', 'JSON.stringify([true].map(memory => ({记忆})))');
  expect(compiler.repairTargets(false)).toEqual([]);
  compiler.finish();
  const [target] = compiler.repairTargets(true);
  expect(target.input.available).toEqual(['rank']);
  expect(makeModelRecord(target, 'memory', 'cfg')).toBeUndefined();
});

it('permits an isolated data read inside an argument only at the final boundary', () => {
  const { compiler } = inspect('cfg', 'JSON.stringify([missing])');
  expect(compiler.repairTargets(false)).toEqual([]);
  compiler.finish();
  const [target] = compiler.repairTargets(true);
  expect(target.input).toMatchObject({ kind: 'reference', source: 'missing' });
  expect(makeModelRecord(target, 'memory', 'cfg')?.replacement).toBe('memory');
});

it.each([
  'JSON.stringify({记忆, 记忆:memory})', 'JSON.stringify({记忆, ...rank})',
  'JSON.stringify({[记忆]:memory})', 'JSON.stringify({记忆, memory, [rank]:true})',
  'JSON.stringify({记忆 /* never consume comments */, memory})',
  'JSON.stringify({group:{记忆},group:{valid:rank}})',
  'JSON.stringify({记忆: missing()})', 'JSON.stringify({记忆: (missing = memory)})',
  'JSON.stringify({记忆: (missing, memory)})', 'JSON.stringify({记忆: missing, another:missing})',
  '({data:missing}).data()', '({data:missing})["data"]()', '[missing][0]()',
  '({data:missing}).data = 1', '["A","B"][({data:missing}).data]', '{[String({记忆})]:1}',
  '[...missing]', '[...({data:missing}).data]', '({nested:{记忆}, ...rank})',
])('does not authorize edits in ambiguous or unsafe contexts: %s', expression => {
  const { compiler } = inspect('cfg', expression);
  compiler.finish();
  expect(compiler.repairTargets(true)).toEqual([]);
});
