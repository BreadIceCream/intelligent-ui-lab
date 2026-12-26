import { describe, expect, it } from 'vitest';
import { parseSource, SourceError } from './index';

const mixed = [
  '# 温度 Temperature',
  '',
  '```iui',
  'state s1 = 20',
  '<Slider label="摄氏温度" value={s1} onChange={s1} />',
  'derive fahrenheit = state.s1 * 1.8 + 32',
  '<Box>',
  '  <Value value={fahrenheit} fallback={68} unit="°F" />',
  '</Box>',
  '```',
  '换算完毕。',
];

describe('parseSource', () => {
  it('保留混排内容、CRLF 和源码行号', () => {
    expect(parseSource(mixed.join('\r\n'), true)).toEqual([
      { kind: 'markdown', line: 1, content: '# 温度 Temperature\r\n\r\n' },
      { kind: 'state', line: 4, name: 's1', value: 20 },
      {
        kind: 'open', line: 5, name: 'Slider', selfClosing: true,
        props: { label: '摄氏温度' }, refs: { value: 's1', onChange: 's1' },
      },
      { kind: 'derive', line: 6, name: 'fahrenheit', expression: 'state.s1 * 1.8 + 32' },
      { kind: 'open', line: 7, name: 'Box', selfClosing: false, props: {}, refs: {} },
      {
        kind: 'open', line: 8, name: 'Value', selfClosing: true,
        props: { fallback: 68, unit: '°F' }, refs: { value: 'fahrenheit' },
      },
      { kind: 'close', line: 9, name: 'Box' },
      { kind: 'markdown', line: 11, content: '换算完毕。' },
    ]);
  });

  it('将普通围栏内的 iui、组件和状态语句保留为 Markdown', () => {
    const markdown = [
      '# 示例',
      '````markdown',
      '```iui',
      '<Slider />',
      '```',
      '````',
      '~~~text',
      '```iui',
      'state s1 = 0',
      '~~~',
      '```iui-example',
      '<Box>',
      '```',
      '- 列表里的 `<Value />`',
      '',
    ].join('\n');
    const items = parseSource(markdown + '```iui\nstate s1 = 1\n```', true);
    expect(items).toEqual([
      { kind: 'markdown', line: 1, content: markdown },
      { kind: 'state', line: 16, name: 's1', value: 1 },
    ]);
  });

  it('逐字符读取时暂存可能的围栏和未换行的 iui 语法', () => {
    const source = mixed.join('\r\n');
    const final = parseSource(source, true);
    for (let end = 0; end <= source.length; end++) {
      const prefix = source.slice(0, end);
      const items = parseSource(prefix, false);
      const completeLines = prefix.split('\n').length - 1;
      expect(items.filter(({ kind }) => kind !== 'markdown')).toEqual(
        final.filter(({ kind, line }) => kind !== 'markdown' && line <= completeLines),
      );
      for (const item of items) {
        if (item.kind !== 'markdown') continue;
        const expected = final.find(({ kind, line }) => kind === 'markdown' && line === item.line);
        expect(expected?.kind === 'markdown' && expected.content.startsWith(item.content)).toBe(true);
      }
    }
  });

  it('解析嵌套 JSON、转义双引号和基本字面量', () => {
    const source = [
      '``` iui ',
      'state selected = false',
      'state label = "中\\\"文"',
      '<Example text="a > b" data={ {"choices":[{"id":1}],"text":"a}\\\"b"} } flag={true} empty={null} />',
      '```',
    ].join('\n');
    expect(parseSource(source, true)).toEqual([
      { kind: 'state', line: 2, name: 'selected', value: false },
      { kind: 'state', line: 3, name: 'label', value: '中"文' },
      {
        kind: 'open', line: 4, name: 'Example', selfClosing: true, refs: {},
        props: { text: 'a > b', data: { choices: [{ id: 1 }], text: 'a}"b' }, flag: true, empty: null },
      },
    ]);
  });

  it.each([
    'state s1 = [1]',
    'state s1 = 1e999',
    'state __proto__ = 1',
    'state false = true',
    'derive result =',
    '<Slider value={1} value={s1} />',
    '<Slider value={s1} value={1} />',
    '<Slider __proto__={1} />',
    '<Slider value={constructor} />',
    '<Slider config={{"prototype":1}} />',
    '<Slider onChange={() => 1} />',
    '<Slider label="text"value={1} />',
    '<Slider value={2 />',
    '<Slider label="未结束 />',
    '<Box><Value /></Box>',
    '没有受支持的语法',
  ])('拒绝完整的非法行 %s，并指出位置', (line) => {
    const source = `开头\r\n\r\n\`\`\`iui\r\n${line}`;
    expect(parseSource(source, false)).toEqual([{ kind: 'markdown', line: 1, content: '开头\r\n\r\n' }]);
    expect(() => parseSource(source + '\r\n', false)).toThrow(SourceError);
    expect(() => parseSource(source, true)).toThrow(expect.objectContaining({ line: 4 }));
  });

  it('结束时定位缺少结束行的 iui 围栏', () => {
    const source = '# 温度\n```iui\nstate s1 = 20\n';
    expect(parseSource(source, false).at(-1)).toEqual({ kind: 'state', line: 3, name: 's1', value: 20 });
    expect(() => parseSource(source, true)).toThrow(expect.objectContaining({ line: 2 }));
    expect(parseSource(source + '```', true)).toEqual(parseSource(source, false));
  });
});
