import { expect, it } from 'vitest';
import { BlockSourceParser, parseSource, SourceError, SourceProtocolError } from './index';

const fence = '```';

it('只隔离混排文档中已闭合的执行围栏，普通示例照常保留', () => {
  const markdown = '````markdown\r\n```js live\r\nconst never = ;\r\n```\r\n````\r\n';
  const opener = markdown + '```js live\r\n';
  const content = 'const before = 1;\r\nconst bad = );\r\n';
  const source = `${opener}${content}${fence}\r\n<Divider />`;
  const prefix = parseSource(`${opener}${content}${fence}`, false, true);
  expect(prefix).toMatchObject([{ kind: 'markdown', content: markdown }]);
  expect(parseSource(source, true, true)).toMatchObject([
    { kind: 'markdown', content: markdown },
    {
      kind: 'script', line: 6, body: [],
      fault: {
        kind: 'js', start: opener.length, end: opener.length + content.length, content,
        line: 7, column: 1, errorLine: 8, errorColumn: 13,
      },
    },
    { kind: 'jsx', line: 10 },
  ]);
  expect(() => parseSource(source, true)).toThrow(expect.objectContaining({ line: 8, column: 13 }));
  expect(() => parseSource(opener + content, true, true)).toThrow('js live 围栏缺少结束行');
});

it('CFG 结束标记完整到达后才提交损坏块，后续块照常解析', () => {
  const setup = '@@md\n```js live\nconst invalid = ;\n```\n@@end\n';
  const start = setup.length + '@@js\n'.length;
  const content = 'const x = );';
  const partial = `${setup}@@js\n${content}\n@@end`;
  const source = `${partial}\n@@jsx\n<Divider />\n@@end\n`;
  const parser = new BlockSourceParser('cfg', true);
  expect(parser.read(partial, false)).toMatchObject([{ kind: 'markdown', content: '```js live\nconst invalid = ;\n```' }]);
  expect(parser.read(source, false)).toMatchObject([
    { kind: 'markdown' },
    {
      kind: 'script', line: 7, body: [],
      fault: { kind: 'js', start, end: start + content.length, content, line: 7, column: 1, errorLine: 7, errorColumn: 11 },
    },
    { kind: 'jsx', line: 10 },
  ]);
  expect(parser.read(source, true)).toHaveLength(3);
  expect(() => new BlockSourceParser('cfg').read(source, true)).toThrow(expect.objectContaining({ line: 7, column: 11 }));
});

it('JSON 损坏块保留解码正文和包含转义的原文位置', () => {
  const script = String.raw`const n = 1;\nconst bad = \u0029;`;
  const jsx = String.raw`\u003cValue value={1+\u007d />`;
  const source = `{"blocks":[\r\n  {"js":"${script}"},\r\n  {"jsx":"${jsx}"},\r\n  {"md":"保留"}]}`;
  const scripted = source.indexOf(script);
  const component = source.indexOf(jsx);
  const parser = new BlockSourceParser('json', true);
  expect(parser.read(source.slice(0, scripted + script.length + 1), false)).toEqual([]);
  expect(parser.read(source, true)).toMatchObject([
    {
      kind: 'script', line: 2, body: [], fault: {
        kind: 'js', start: scripted, end: scripted + script.length, content: 'const n = 1;\nconst bad = );',
        line: 2, column: 10, errorLine: 2, errorColumn: 10 + script.indexOf('\\u0029'),
      },
    },
    {
      kind: 'script', line: 3, body: [], fault: {
        kind: 'jsx', start: component, end: component + jsx.length, content: '<Value value={1+} />',
        line: 3, column: 11, errorLine: 3, errorColumn: 11 + jsx.indexOf('\\u007d'),
      },
    },
    { kind: 'markdown', content: '保留' },
  ]);
  expect(() => new BlockSourceParser('json').read(source, true)).toThrow(expect.objectContaining({ line: 2 }));
});

it.each([
  ['cfg', '@@jsx\n<Box><Divider />'],
  ['cfg', '@@jsx\n<Box><Divider />\n@@other\n'],
  ['json', '{"blocks":[{"jsx":"<Value value={"}'],
  ['json', '{"blocks":[{"jsx":"<Value value={","jsx":"<Divider />"}]}'],
] as const)('恢复模式也拒绝 %s 外层损坏或截断', (protocol, source) => {
  expect(() => new BlockSourceParser(protocol, true).read(source, true)).toThrow(SourceProtocolError);
});

it('恢复模式也拒绝解析深度、扫描预算和无法证明边界的 JSX', () => {
  const nested = '<Box>'.repeat(65) + '</Box>'.repeat(65);
  expect(() => new BlockSourceParser('cfg', true).read(`@@jsx\n${nested}\n@@end\n`, true))
    .toThrow('JSX 最多允许 64 层嵌套');
  const script = `const n = ${'('.repeat(5000)}1${')'.repeat(5000)};`;
  expect(() => parseSource(`${fence}js live\n${script}\n${fence}`, true, true)).toThrow('语法嵌套过深');
  expect(() => parseSource('<Text content="' + '>'.repeat(2000), false, true)).toThrow('JSX 语法扫描超过预算');
  expect(() => parseSource('<Box>\n<Value value={1+} />\n</Box>', true, true)).toThrow(SourceError);
});
