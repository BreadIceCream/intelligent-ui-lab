import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource, makeModelRecord, SourceCompiler, inspectPlan } from './index';

type Block = { js: string } | { jsx: string };
function encode(protocol: ModelProtocol, blocks: Block[], final = true): string {
  if (protocol === 'json') return `{"blocks":[${blocks.map(block => JSON.stringify(block)).join(',')}${final ? ']}' : ''}`;
  if (protocol === 'cfg') return blocks.map(block => 'js' in block
    ? `@@js\n${block.js}\n@@end\n` : `@@jsx\n${block.jsx}\n@@end\n`).join('');
  return blocks.map(block => 'js' in block ? `\`\`\`js live\r\n${block.js}\r\n\`\`\`\r\n` : `${block.jsx}\r\n`).join('');
}

const setup = { js: 'const [celsius, setCelsius] = useState(20); const unrelated = "secret 用户值";' };
const bad = { js: 'const fahrenheit = celsius * 1.8 + ;' };
const value = { jsx: '<Value value={fahrenheit} unit="°F" />' };
const slider = { jsx: '<Slider label="温度" value={celsius} onChange={setCelsius} />' };

describe.each(modelProtocols)('%s 可验证的修复目标', protocol => {
  it('完整闭合后提供最小表达式上下文，修复保留后续块和动态依赖', async () => {
    const blocks = [setup, slider, bad];
    const original = (final: boolean, ...tail: Block[]) => encode(protocol, [...blocks, ...tail], final)
      .replace('celsius * 1.8 +', protocol === 'json' ? '\\u0063elsius * 1.8 +' : 'celsius * 1.8 +');
    const compiler = new SourceCompiler('temperature', { protocol, recover: true });
    const partial = original(false);
    expect(compiler.append(partial).snapshot?.bindings).toHaveLength(1);
    const [target] = compiler.repairTargets(false);
    expect(target.input).toMatchObject({
      kind: 'expression', source: 'celsius * 1.8 +', available: ['celsius'], required: ['celsius'],
    });
    expect(JSON.stringify(target.input)).not.toMatch(/secret|setCelsius|useState|unrelated/);

    const complete = original(true, value, { jsx: '<Text content="生成后的说明 😀" />' });
    compiler.append(complete.slice(partial.length));
    // 流尚未结束时只有脚本语法错误，依赖它的视图仍可等待后置声明。
    expect(compiler.unresolvedCount).toBe(1);
    expect(compiler.finish().diagnostics).toMatchObject([{ stage: 'compile' }]);
    expect(compiler.repairTargets(true)[0].input.id).toBe(target.input.id);
    expect(compiler.unresolvedCount).toBe(2);
    const record = makeModelRecord(target, 'celsius * 1.8 + 32', protocol)!;
    expect(record).toMatchObject({ method: 'model', code: 'model.replace' });
    expect(complete.slice(record.start, record.end)).toEqual(protocol === 'json' ? '\\u0063elsius * 1.8 +' : target.input.source);
    const effective = applyRepairRecords(complete, [record]);
    expect(effective).toContain('celsius * 1.8 + 32 ;');
    expect(effective).toContain('生成后的说明 😀');
    if (protocol === 'legacy') expect(effective).toContain('+ 32 ;\r\n```');
    const candidate = compileSource(effective, 'temperature', protocol);
    const runtime = await createQuickJSEngine();
    try {
      await expect(runtime.evaluate(
        candidate.source, { celsius: 30 }, [...candidate.outputs, '$ui'], { ...candidate.collections, $ui: 'ui' },
      )).resolves.toMatchObject({ fahrenheit: 86, $ui: { children: [
        { type: 'Slider', props: { value: 30 } }, { type: 'Value', props: { value: 86 } },
        { type: 'Text', props: { content: '生成后的说明 😀' } },
      ] } });
    } finally {
      runtime.dispose();
    }
  });

  it('仅补必要静态 label，保留节点、事件和其他属性', () => {
    const original = encode(protocol, [setup, { jsx: '<Slider value={celsius} onChange={setCelsius} unit="°C" />' }, value]);
    const compiler = new SourceCompiler('temperature', { protocol, recover: true });
    compiler.append(original);
    const [target] = compiler.repairTargets(false);
    expect(target.input).toEqual(expect.objectContaining({ kind: 'label', source: '<Slider>', available: ['celsius'], required: [] }));
    expect(original.slice(target.start, target.end)).toBe('Slider');
    const label = '温度 “当前” "℃" 😀';
    const record = makeModelRecord(target, label, protocol)!;
    const effective = applyRepairRecords(original, [record]);
    expect(effective).toContain('onChange={setCelsius}');
    const recovered = new SourceCompiler('temperature', { protocol, recover: true }).replace(effective, true).snapshot!;
    expect(inspectPlan(recovered).root.children?.[0]).toMatchObject({ type: 'Slider', props: { label, unit: '°C', value: 20 } });
    expect(recovered.bindings[0]).toMatchObject({ nodeId: 'n1', eventId: 'e1', state: 'celsius' });
    for (const invalid of ['多行\n标签', '<Text />', '', '长'.repeat(81)]) expect(makeModelRecord(target, invalid, protocol)).toBeUndefined();
  });
});

it.each(modelProtocols)('%s 只替换未绑定的读取，保留运算、括号和转义边界', protocol => {
  const original = encode(protocol, [setup, { js: 'const 结果 = (celsius +\n  offset);' }, { jsx: '<Value value={结果} />' }])
    .replace('offset', protocol === 'json' ? '\\u006fffset' : 'offset');
  const compiler = new SourceCompiler('temperature', { protocol, recover: true });
  compiler.replace(original, true);
  const [target] = compiler.repairTargets(true);
  expect(target.kind).toBe('reference');
  expect(target.input.source).toBe('offset');
  expect(original.slice(target.start, target.end)).toBe(protocol === 'json' ? '\\u006fffset' : 'offset');
  const record = makeModelRecord(target, '32', protocol)!;
  const effective = applyRepairRecords(original, [record]);
  expect(effective).toContain(protocol === 'json' ? 'const 结果 = (celsius +\\n  32);' : 'const 结果 = (celsius +\n  32);');
  expect(inspectPlan(compileSource(effective, 'temperature', protocol)).root.children?.[0].type).toBe('Value');
});

it('仅主流结束时允许替换单个找不到的计算项', () => {
  const protocol = 'cfg';
  const original = encode(protocol, [setup, { js: 'const fahrenheit = celsius * 1.8 + offset;' }, value]);
  const compiler = new SourceCompiler('temperature', { protocol, recover: true });
  compiler.append(original);
  expect(compiler.repairTargets(false)).toEqual([]);
  const [target] = compiler.repairTargets(true);
  expect(target.input).toMatchObject({ source: 'offset', available: ['celsius', 'unrelated'], required: [], allowLiteral: true });
  expect(makeModelRecord(target, '32', protocol)).toBeDefined();
  expect(makeModelRecord(target, 'celsius * 1.8 + unrelated', protocol)).toBeUndefined();
});

it.each([
  '86', 'celsius * 0 + 86', 'celsius * 1.8 + unregistered', 'celsius * 1.8 + Math.random()',
  'celsius * 1.8 + fetch("example.invalid")', 'celsius * 1.8 + (celsius = 32)',
  'celsius * 1.8 + (0 / 0)', 'celsius * 1.8 + (1 / 0)', 'celsius * 1.8 + 1e3080',
  'celsius * 1.8 + 32; const added = 1', 'celsius * 1.8 + 32 // comment', '0 '.repeat(510),
])('拒绝越界候选 %s', candidate => {
  const protocol = 'cfg';
  const compiler = new SourceCompiler('temperature', { protocol, recover: true });
  compiler.append(encode(protocol, [setup, bad]));
  const [target] = compiler.repairTargets(false);
  expect(makeModelRecord(target, candidate, protocol)).toBeUndefined();
});

it('区分零除数和零系数，允许可见操作数但不能改动原运算', () => {
  const protocol = 'cfg';
  const compiler = new SourceCompiler('temperature', { protocol, recover: true });
  compiler.append(encode(protocol, [setup, { js: 'const scale = celsius / ;' }]));
  const [target] = compiler.repairTargets(false);
  expect(makeModelRecord(target, 'celsius / -0', protocol)).toBeUndefined();
  expect(makeModelRecord(target, 'celsius / -2', protocol)).toBeDefined();
  compiler.replace(encode(protocol, [setup, { js: 'const scale = celsius * ;' }]));
  const [product] = compiler.repairTargets(false);
  expect(makeModelRecord(product, 'celsius * 0', protocol)).toBeDefined();
  expect(makeModelRecord(product, 'celsius * celsius', protocol)).toBeDefined();
  expect(makeModelRecord(product, 'celsius * setCelsius', protocol)).toBeUndefined();
  expect(makeModelRecord(product, 'celsius + 0', protocol)).toBeUndefined();
  compiler.replace(encode(protocol, [setup, { js: 'const [price,setPrice]=useState(2);' }, { js: 'const total = celsius * ;' }]));
  const [withPrice] = compiler.repairTargets(false);
  expect(makeModelRecord(withPrice, 'celsius * price', protocol)).toBeDefined();
});

it('不暴露未闭合块、无法单独定位的声明及无效事件的标签', () => {
  const protocol = 'legacy';
  const compiler = new SourceCompiler('temperature', { protocol, recover: true });
  compiler.append(encode(protocol, [setup]) + '```js live\r\n' + bad.js);
  expect(compiler.repairTargets(false)).toEqual([]);
  const unsupported = encode(protocol, [setup, { js: `${bad.js} const other = 1;` },
    { jsx: '<Slider value={celsius} onChange={missingSetter} />' },
    { jsx: '<Link href="javascript:alert(1)" />' }]);
  compiler.replace(unsupported, true);
  expect(compiler.repairTargets(true)).toEqual([]);
});
