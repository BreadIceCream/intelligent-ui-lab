import { describe, expect, it } from 'vitest';
import { BlockSourceParser, SourceProtocolError, validateBlockProtocol } from './index';

describe('显式内容块', () => {
  it('在结束标记全部收到后提交 CFG 块，保留正文中的单 @、围栏和换行', () => {
    const content = '\n```js live\nconst example = 1;\n```\n<Text />\n例子 name@example.org\n@';
    const markdown = `@@md\n${content}\n@@end\n`;
    const script = '@@js\nconst n = 2;\n@@end\n';
    const jsx = '@@jsx\n<Box><Value value={n} /></Box>\n@@end\n';
    const source = markdown + script + jsx;
    const parser = new BlockSourceParser('cfg');
    for (let end = 0; end <= source.length; end++) {
      const count = [markdown.length, markdown.length + script.length, source.length].filter(offset => end >= offset).length;
      expect(parser.read(source.slice(0, end), false)).toHaveLength(count);
    }
    expect(parser.read(source, true)).toMatchObject([
      { kind: 'markdown', line: 2, content },
      { kind: 'script', body: [{ start: source.indexOf('const n'), loc: { start: { column: 0 } } }] },
      { kind: 'jsx', node: { start: source.indexOf('<Box>'), children: [{ type: 'JSXElement' }] } },
    ]);
  });

  it('在 JSON 单键对象闭合后提交，保留转义与原始位置', () => {
    const markdown = String.raw`{"md":"字\r\n🎨\u0022\u002f\\ @@end\n"}`;
    const jsx = String.raw`{"jsx":"\n<Box>\n  \u003cText content=\"OK\" />\n</Box>"}`;
    const prefix = '{\r\n  "blocks": [';
    const source = `${prefix}${markdown},\r\n  ${jsx} ]\n}\n`;
    const parser = new BlockSourceParser('json');
    for (let end = 0; end <= source.length; end++) {
      const count = [prefix.length + markdown.length, source.indexOf(jsx) + jsx.length].filter(offset => end >= offset).length;
      expect(parser.read(source.slice(0, end), false)).toHaveLength(count);
    }
    const nodeStart = source.indexOf('<Box>');
    const childStart = source.indexOf('\\u003c');
    const lineStart = source.lastIndexOf('\n', childStart) + 1;
    expect(parser.read(source, true)).toMatchObject([
      { kind: 'markdown', line: 2, content: '字\r\n🎨"/\\ @@end\n' },
      { kind: 'jsx', line: 3, node: {
        start: nodeStart,
        children: [
          { type: 'JSXText' },
          { type: 'JSXElement', start: childStart, loc: { start: { index: childStart, line: 3, column: childStart - lineStart } } },
          { type: 'JSXText' },
        ],
      } },
    ]);
  });

  it.each([
    '', '\n@@md\n正文\n@@end\n', '@@md\n\n@@end\n', '@@md\n正文\n@@end',
    '@@md\n正文@@残片\n@@end\n', '@@md\n正文\n@@other\n', '@@md\r\n正文\n@@end\n', '@@md\n正文\n@@end\n尾部',
  ])('拒绝非法 CFG 包络 %j', source => {
    expect(() => validateBlockProtocol(source, 'cfg')).toThrow(SourceProtocolError);
  });

  it.each([
    '', '{"blocks":[]}', '{"blocks":[{"md":""}]}', '{"blocks":[{"md":123}]}', '{"blocks":[{"markdown":"正文"}]}',
    '{"blocks":[{"md":"正文","md":"重复"}]}', '{"blocks":[{"md":"正文","jsx":"<Text />"}]}',
    '{"blocks":[{"md":"正文"},]}', '{"blocks":[{"md":"正文"}],"blocks":[]}', '{"blocks":[{"md":"正文"}]}1',
    String.raw`{"blocks":[{"md":"\q"}]}`, String.raw`{"blocks":[{"md":"\u12x4"}]}`,
    '{"blocks":[{"md":"实际\n换行"}]}', '{"blocks":[{"md":"正文"}]}\u00a0',
  ])('拒绝非法 JSON 包络 %j', source => {
    expect(() => validateBlockProtocol(source, 'json')).toThrow(SourceProtocolError);
  });

  it.each(['<Divider /><Divider />', '<><Divider /></>', '(<Divider />)', '<Divider /> // 额外内容'])
    ('要求 JSX 块是单个组件元素 %j', content => {
      const source = JSON.stringify({ blocks: [{ jsx: content }] });
      expect(() => validateBlockProtocol(source, 'json')).not.toThrow();
      expect(() => new BlockSourceParser('json').read(source, true)).toThrow(expect.objectContaining({ name: 'SourceError' }));
    });

  it('将 Babel 的错误定位到 JSON 中的转义起点', () => {
    const source = String.raw`{"blocks":[{"js":"const n = 1;\nconst bad = \u0029;"}]}`;
    const offset = source.indexOf('\\u0029');
    expect(() => new BlockSourceParser('json').read(source, true)).toThrow(expect.objectContaining({
      name: 'SourceError', line: 1, column: offset + 1, offset,
    }));
  });
});
