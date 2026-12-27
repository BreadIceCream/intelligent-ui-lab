import { describe, expect, it } from 'vitest';
import { BlockSourceParser, parseSource, SourceProtocolError, validateBlockProtocol } from './index';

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

  it('CFG 闭合前保留之前完整的块，闭合后按顺序提交并列根和片段', () => {
    const script = '@@js\nconst n = 2;\n@@end\n';
    const prefix = `${script}@@jsx\n<Divider />\n<><Box><><Text content="同组" /></></Box>\n`;
    const beforeEnd = `${prefix}<Badge content="就绪" /></>\n<Value value={n} />\n@@end`;
    const source = `${beforeEnd}\n`;
    const parser = new BlockSourceParser('cfg');
    expect(parser.read(prefix, false)).toMatchObject([{ kind: 'script' }]);
    expect(parser.read(beforeEnd, false)).toHaveLength(1);
    expect(parser.read(source, false)).toMatchObject([
      { kind: 'script' },
      { kind: 'jsx', line: 5, node: { start: source.indexOf('<Divider'), openingElement: { name: { name: 'Divider' } } } },
      { kind: 'jsx', line: 6, node: { start: source.indexOf('<Box>'), children: [
        { type: 'JSXElement', start: source.indexOf('<Text '), openingElement: { name: { name: 'Text' } } },
      ] } },
      { kind: 'jsx', line: 7, node: { start: source.indexOf('<Badge'), openingElement: { name: { name: 'Badge' } } } },
      { kind: 'jsx', line: 8, node: { start: source.indexOf('<Value'), openingElement: { name: { name: 'Value' } } } },
    ]);
    expect(parser.read(source, true)).toHaveLength(5);
  });

  it('JSON 的并列根与片段保留节点和属性的原文 UTF-16 位置', () => {
    const jsx = String.raw`{"jsx":"\u003c\u003e\n\u003cText \u0063ontent=\"好🎨\" />\n</>\r\n<Badge content=\"就绪\" />"}`;
    const prefix = '{"blocks":[\r\n  ';
    const source = `${prefix}${jsx}\r\n]}`;
    const parser = new BlockSourceParser('json');
    expect(parser.read(prefix + jsx.slice(0, -1), false)).toHaveLength(0);
    const nodeStart = source.indexOf('\\u003cText');
    const attrStart = source.indexOf('\\u0063ontent');
    const attrEnd = source.indexOf(' />');
    const badgeStart = source.indexOf('<Badge');
    const lineStart = source.indexOf('\n') + 1;
    expect(parser.read(prefix + jsx, false)).toMatchObject([
      { kind: 'jsx', line: 2, node: {
        start: nodeStart, end: attrEnd + ' />'.length,
        openingElement: { name: { name: 'Text' }, attributes: [{
          start: attrStart, end: attrEnd, value: { value: '好🎨' },
          loc: { start: { index: attrStart, line: 2, column: attrStart - lineStart } },
        }] },
      } },
      { kind: 'jsx', line: 2, node: {
        start: badgeStart,
        loc: { start: { index: badgeStart, line: 2, column: badgeStart - lineStart } },
        openingElement: { name: { name: 'Badge' } },
      } },
    ]);
    expect(parser.read(source, true)).toHaveLength(2);
  });

  it.each([
    '(<Divider />)', '<Divider /> // 额外内容', '<Divider /> &nbsp;', '<Divider />{fetch("example.invalid")}',
    '<>{/* comment */}<Divider /></>', '<Box><>{1}</></Box>', '<Divider /></> //',
    '</> || <><Divider />', '<Divider /><Box>', '< key="x"><Divider /></>',
  ])('拒绝显式块中的文本、表达式、未闭合或逃逸包装的内容 %j', content => {
    const source = JSON.stringify({ blocks: [{ jsx: content }] });
    expect(() => validateBlockProtocol(source, 'json')).not.toThrow();
    expect(() => new BlockSourceParser('json').read(source, true)).toThrow(expect.objectContaining({ name: 'SourceError' }));
  });

  it('不发布同一损坏块中曾完整的根，也不影响后续独立块', () => {
    const broken = '<Divider />\n{fetch("example.invalid")}';
    const source = `@@jsx\n${broken}\n@@end\n@@jsx\n<Value value={2} />\n@@end\n`;
    expect(new BlockSourceParser('cfg', true).read(source, true)).toMatchObject([
      { kind: 'script', body: [], fault: { kind: 'jsx', content: broken, errorLine: 3, errorColumn: 1 } },
      { kind: 'jsx', node: { openingElement: { name: { name: 'Value' } } } },
    ]);
  });

  it('保留真实 JSX 深度预算，合成片段不占深度', () => {
    const wrapped = (depth: number) => '<>'.repeat(depth) + '<Divider />' + '</>'.repeat(depth);
    const source = (depth: number) => JSON.stringify({ blocks: [{ jsx: wrapped(depth) }] });
    expect(new BlockSourceParser('json').read(source(63), true)).toMatchObject([
      { kind: 'jsx', node: { openingElement: { name: { name: 'Divider' } } } },
    ]);
    expect(() => new BlockSourceParser('json', true).read(source(64), true)).toThrow('JSX 最多允许 64 层嵌套');
  });

  it('混排协议仍要求另起一行，且不将片段当作注册元素', () => {
    expect(parseSource('<Divider />\n<Divider />', true)).toHaveLength(2);
    expect(() => parseSource('<Divider /><Divider />', true)).toThrow('JSX 组件结束后请另起一行');
    expect(() => parseSource('<><Divider /></>', true)).toThrow('需要独立的 JSX 组件元素');
  });

  it('将 Babel 的错误定位到 JSON 中的转义起点', () => {
    const source = String.raw`{"blocks":[{"js":"const n = 1;\nconst bad = \u0029;"}]}`;
    const offset = source.indexOf('\\u0029');
    expect(() => new BlockSourceParser('json').read(source, true)).toThrow(expect.objectContaining({
      name: 'SourceError', line: 1, column: offset + 1, offset,
    }));
  });
});
