import { describe, expect, it } from 'vitest';
import { parseSource, SourceError } from './index';

const mixed = [
  '# 温度 Temperature',
  '',
  '```js live',
  'const [value, setValue] = useState(20);',
  'const fahrenheit = value * 1.8 + 32;',
  '```',
  '  <Box>',
  '    <Value',
  '      value={fahrenheit}',
  '      unit="°F"',
  '    />',
  '    <Text>摄氏温度 {value}</Text>',
  '  </Box>',
  '换算完毕。',
].join('\r\n');

describe('parseSource', () => {
  it('保留 Markdown 和 CRLF，并为跨行 JSX 与脚本保留原始位置', () => {
    const [intro, script, box, outro] = parseSource(mixed, true);
    expect(intro).toEqual({ kind: 'markdown', line: 1, content: '# 温度 Temperature\r\n\r\n' });
    expect(script).toMatchObject({
      kind: 'script', line: 3, body: [
        { type: 'VariableDeclaration', loc: { start: { line: 4, column: 0 } } },
        { type: 'VariableDeclaration', loc: { start: { line: 5, column: 0 } } },
      ],
    });
    expect(box).toMatchObject({
      kind: 'jsx', line: 7, node: {
        loc: { start: { line: 7, column: 2, index: mixed.indexOf('<Box>') }, end: { line: 13, column: 8 } },
        children: [
          { type: 'JSXText' },
          { type: 'JSXElement', openingElement: {
            loc: { start: { line: 8, column: 4 } },
            attributes: [
              { loc: { start: { line: 9 } }, value: { expression: { name: 'fahrenheit' } } },
              { loc: { start: { line: 10 } } },
            ],
          } },
          { type: 'JSXText' },
          { type: 'JSXElement', children: [
            { type: 'JSXText', value: '摄氏温度 ' },
            { type: 'JSXExpressionContainer', expression: { name: 'value' } },
          ] },
          { type: 'JSXText' },
        ],
      },
    });
    expect(outro).toEqual({ kind: 'markdown', line: 14, content: '换算完毕。' });
  });

  it('保留普通和历史围栏中的 JSX 和声明', () => {
    const markdown = [
      '```js', 'const x = 1;', '```',
      '```jsx', '<Box />', '```',
      '```iui', 'state x = 1', '<Value />', '```',
      '````markdown', '```js live', 'const x = 2;', '```', '````',
      '~~~js live', '<Row />', '~~~',
      '段落中的 <Text />',
      '',
    ].join('\n');
    expect(parseSource(markdown + '<Box><Text>示例</Text></Box>', true)).toMatchObject([
      { kind: 'markdown', line: 1, content: markdown },
      { kind: 'jsx', line: 20, node: { children: [{ type: 'JSXElement' }] } },
    ]);
  });

  it('保留 Markdown 自动链接并识别独立行的小写标签', () => {
    const markdown = '<https://example.com>\n<MAILTO:a@example.com>\n<a@example.com> 是邮箱。\n';
    expect(parseSource(markdown + '<custom />', true)).toMatchObject([
      { kind: 'markdown', line: 1, content: markdown },
      { kind: 'jsx', line: 4, node: { openingElement: { name: { name: 'custom' } } } },
    ]);
  });

  it('逐字符暂存执行围栏和跨行 JSX，在续传时补全', () => {
    const intro = '# 温度 Temperature\r\n\r\n';
    const scriptEnd = mixed.indexOf('```\r\n', mixed.indexOf('const fahrenheit')) + 4;
    const startJsx = mixed.indexOf('<Box>');
    for (let end = 0; end <= mixed.length; end++) {
      const items = parseSource(mixed.slice(0, end), false);
      const example = items.find(item => item.kind === 'script');
      expect(example !== undefined).toBe(end >= scriptEnd);
      if (end <= startJsx + '<Box>'.length) {
        const markdown = items.filter(item => item.kind === 'markdown');
        expect(markdown.every(item => intro.startsWith(item.content))).toBe(true);
      }
    }
    expect(parseSource(mixed, false)).toEqual(parseSource(mixed, true));
  });

  it('暂时闭合已就绪的容器并保留完整子节点', () => {
    const complete = '<Text>前置</Text>\n<Box>\n  <Row>\n    <Text>就绪</Text>\n';
    const pending = complete + '    <Value value={\n';
    expect(parseSource(pending, false)).toEqual(parseSource(complete, false));
    const [text, box] = parseSource(pending, false);
    expect(text.kind).toBe('jsx');
    expect(box).toMatchObject({ kind: 'jsx', node: {
      closingElement: null,
      end: complete.lastIndexOf('</Text>') + '</Text>'.length,
      loc: { end: { line: 4, column: 19 } },
      children: [
        { type: 'JSXText' },
        { type: 'JSXElement', closingElement: null, children: [{ type: 'JSXText' }, { type: 'JSXElement' }] },
      ],
    } });
    expect(parseSource('<Box>\n', false)).toMatchObject([{ kind: 'jsx', node: { closingElement: null, children: [] } }]);
    expect(parseSource('<Text>未闭合 {value}', false)).toEqual([]);
  });

  it('让 Babel 识别引号、箭头和表达式内的分隔符', () => {
    const source = '<Box>\n  <Button label="a > b" onClick={() => setN(n > 1 ? 2 : 3)} />\n'
      + '  <Text>{n > 1 ? "}" : "{"}</Text>\n</Box>';
    for (let end = 0; end < source.length; end++) {
      expect(() => parseSource(source.slice(0, end), false)).not.toThrow();
    }
    expect(parseSource(source, true)).toMatchObject([{ kind: 'jsx', node: { children: [
      { type: 'JSXText' },
      { openingElement: { attributes: [
        { value: { type: 'StringLiteral', value: 'a > b' } },
        { value: { expression: { type: 'ArrowFunctionExpression' } } },
      ] } },
      { type: 'JSXText' },
      { children: [{ expression: { type: 'ConditionalExpression' } }] },
      { type: 'JSXText' },
    ] } }]);
  });

  it.each([
    ['# 开头\n```js live\nconst value =\n', 2],
    ['# 开头\n```js live\nconst value = );\n```', 3],
    ['# 开头\n<Box>\n <Value value={)} />\n</Box>', 3],
    ['# 开头\n<Box>\n</Row>', 3],
    ['# 开头\n<Text content={', 2],
    ['# 开头\n<', 2],
  ] as const)('报告不完整或非法源文的准确行号', (source, line) => {
    expect(() => parseSource(source, true)).toThrow(expect.objectContaining({ name: 'SourceError', line }));
  });

  it('限制反复试探和 JSX 嵌套深度', () => {
    expect(() => parseSource('<Text content="' + '>'.repeat(2000), false)).toThrow(SourceError);
    expect(() => parseSource('<Box>\n'.repeat(65), false)).toThrow(expect.objectContaining({ line: 65 }));
  });
});
