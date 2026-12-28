import { applyRepairRecords, type ModelProtocol } from '@iui/protocol';
import { expect, it } from 'vitest';
import { BlockSourceParser, parseSource, SourceError } from './index';

const fence = '```';

function frame(protocol: ModelProtocol, body: string) {
  if (protocol === 'legacy') {
    const pending = `🧪 读数示例\r\n${fence}js live\r\n${body}\r\n${fence}`;
    return { pending, source: `${pending}\r\n<Divider />\r\n`, quote: '"' };
  }
  if (protocol === 'cfg') {
    const pending = `@@md\n🧪 读数示例\n@@end\n@@js\n${body}\n@@end`;
    return { pending, source: `${pending}\n@@jsx\n<Divider />\n@@end\n`, quote: '"' };
  }
  const pending = `{"blocks":[\r\n{"md":"🧪 读数示例"},\r\n{"js":${JSON.stringify(body)}`;
  return { pending, source: `${pending}},\r\n{"jsx":"<Divider />"}]}`, quote: '\\"' };
}

function createParser(protocol: ModelProtocol, recover: boolean) {
  if (protocol === 'legacy') return (source: string, final: boolean) => parseSource(source, final, recover);
  const parser = new BlockSourceParser(protocol, recover);
  return (source: string, final: boolean) => parser.read(source, final);
}

function rawLocation(source: string, index: number) {
  const lines = source.slice(0, index).split(/\r\n|[\r\n\u2028\u2029]/u);
  return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

// LAB 的第二个 JS 块在预计耗时差值末尾以普通双引号收尾。
const labRows = 'const compareRows=[["预计耗时",`${baseTime.toFixed(1)} 分钟`,`${totalTime.toFixed(1)} 分钟`,`${(totalTime-baseTime>=0?"+":"")}${(totalTime-baseTime).toFixed(1)} 分钟"]];';
const labScript = `const baseTime = 2;\r\nconst totalTime = 3;\r\nconst title = "🧪"; ${labRows}`;

it.each(['legacy', 'cfg', 'json'] as const)('%s 只修复已闭合 LAB 脚本的末尾模板分隔符', protocol => {
  const { pending, source, quote } = frame(protocol, labScript);
  const recover = createParser(protocol, true);
  expect(recover(pending, false)).toMatchObject([{ kind: 'markdown' }]);
  expect(() => createParser(protocol, true)(pending.slice(0, -1), true)).toThrow(SourceError);

  const items = recover(source, false);
  expect(items.map(item => item.kind)).toEqual(['markdown', 'script', 'jsx']);
  const script = items.find(item => item.kind === 'script');
  expect(script?.fault).toBeUndefined();
  expect(script?.body.at(-1)).toMatchObject({
    type: 'VariableDeclaration', kind: 'const', declarations: [{ id: { name: 'compareRows' } }],
  });
  const start = pending.lastIndexOf(quote);
  const end = start + quote.length;
  expect(script?.repair).toEqual({
    code: 'syntax.template-delimiter', method: 'local', start, end, replacement: '`', ...rawLocation(source, start),
  });
  expect(recover(source, true)).toEqual(items);

  const strict = createParser(protocol, false);
  expect(() => strict(source, true)).toThrow(expect.objectContaining({
    name: 'SourceError', message: 'Unterminated template.', ...rawLocation(source, start - ' 分钟'.length),
  }));
  const repaired = applyRepairRecords(source, [script!.repair!]);
  expect(repaired).toBe(source.slice(0, start) + '`' + source.slice(end));
  expect(createParser(protocol, false)(repaired, true).map(item => item.kind)).toEqual(['markdown', 'script', 'jsx']);
});

it('JSON 的 Unicode 转义按整段替换，行列包含前导代理对', () => {
  const encoded = 'const data = { label: `${1} 🧪 分钟\\u0022 };';
  const source = `{"blocks":[\r\n{"js":"${encoded}"}]}`;
  const [script] = new BlockSourceParser('json', true).read(source, true);
  expect(script.kind).toBe('script');
  if (script.kind !== 'script') throw new Error('预期解析为脚本');
  const start = source.indexOf('\\u0022');
  expect(script.repair).toEqual({
    method: 'local', code: 'syntax.template-delimiter', start, end: start + 6, replacement: '`',
    ...rawLocation(source, start),
  });
  const repaired = applyRepairRecords(source, [script.repair!]);
  expect(JSON.parse(repaired).blocks[0].js).toBe('const data = { label: `${1} 🧪 分钟` };');
  expect(new BlockSourceParser('json').read(repaired, true)).toMatchObject([{ kind: 'script' }]);
});

it('允许末尾单引号，但不改动本来有效的模板', () => {
  const broken = "const label = `${1} 分钟';";
  const valid = "const label = `${1} minutes'`;";
  expect(createParser('legacy', true)(frame('legacy', broken).source, true)).toMatchObject([
    { kind: 'markdown' }, { kind: 'script', repair: { method: 'local', replacement: '`' } }, { kind: 'jsx' },
  ]);
  const source = frame('legacy', valid).source;
  expect(createParser('legacy', true)(source, true)).toEqual(createParser('legacy', false)(source, true));
});

it.each([
  ['普通字符串', 'const data = "未闭合;'],
  ['无插值模板', 'const data = `未闭合";'],
  ['变量更新', 'let data = `${1} 分钟";'],
  ['函数调用参数', 'const data = build(`${1} 分钟");'],
  ['后续语句', 'const data = `${1} 分钟"; next();'],
  ['模板末段有多个引号', 'const data = `${1} 分钟"; const other = "'],
  ['结束分隔存在歧义', 'const data = [`${1} 分钟",];'],
  ['指令序言', '"use strict"; const data = `${1} 分钟";'],
  ['探测超过预算', 'const data = `${1} ' + 'x'.repeat(64 * 1024) + '";'],
])('保留隔离而不修复%s', (_, body) => {
  const { source } = frame('cfg', body);
  const items = createParser('cfg', true)(source, true);
  expect(items).toMatchObject([{ kind: 'markdown' }, { kind: 'script', body: [], fault: { kind: 'js' } }, { kind: 'jsx' }]);
  expect(items[1]).not.toHaveProperty('repair');
  expect(() => createParser('cfg', false)(source, true)).toThrow(SourceError);
});
