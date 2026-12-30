import { parseExpression } from '@babel/parser';
import { expect, it, vi } from 'vitest';
import { BlockSourceParser, SourceError, SourceProtocolError } from './index';

vi.mock('@babel/parser', async importOriginal => {
  const parser = await importOriginal<typeof import('@babel/parser')>();
  return { ...parser, parseExpression: vi.fn(parser.parseExpression) };
});

const protocols = ['cfg', 'json'] as const;

function envelope(protocol: typeof protocols[number]) {
  if (protocol === 'cfg') {
    return { prefix: '@@jsx\n', frame: (jsx: string) => jsx, halfEnd: '\n@@en', end: 'd\n', blockStart: 0 };
  }
  const prefix = '{"blocks":[{"jsx":"';
  return { prefix, frame: (jsx: string) => JSON.stringify(jsx).slice(1, -1), halfEnd: '"', end: '}]}', blockStart: prefix.lastIndexOf('{') };
}

it.each(protocols)('%s 逐字符接收并列根和透明片段，封口前只暴露稳定子树', protocol => {
  const parser = new BlockSourceParser(protocol);
  const { prefix, frame, halfEnd, end, blockStart } = envelope(protocol);
  const base = '<Divider />\n<><Card title="布局"><><Text>好🎨</Text>';
  const partial = prefix + frame(base);
  const childStart = partial.indexOf('<Text>');
  let atChildEnd;
  for (let at = 1; at <= partial.length; at++) {
    expect(parser.read(partial.slice(0, at), false)).toEqual([]);
    const preview = parser.previewJsx();
    expect(preview?.end ?? 0).toBeLessThanOrEqual(at);
    if (at < partial.length) expect(preview?.items[1]?.node.children.some(child => child.start === childStart)).not.toBe(true);
    else atChildEnd = preview;
  }
  expect(atChildEnd).toMatchObject({
    blockStart, end: partial.length, items: [
      { kind: 'jsx', node: { openingElement: { name: { name: 'Divider' } } } },
      { kind: 'jsx', node: {
        end: partial.length, closingElement: null, openingElement: { name: { name: 'Card' } },
        children: [{ type: 'JSXElement', start: childStart, end: partial.length, children: [{ value: '好🎨' }] }],
      } },
    ],
  });
  expect(atChildEnd?.items.every(item => !Object.hasOwn(item, 'blockStart'))).toBe(true);
  expect(parser.previewJsx()).toBe(atChildEnd);
  parser.read(partial, false);
  expect(parser.previewJsx()).toBe(atChildEnd);

  const doneBody = partial + frame('</></Card><Badge content="就绪" /></>');
  expect(parser.read(doneBody, false)).toEqual([]);
  const fullPreview = parser.previewJsx();
  expect(fullPreview?.items).toHaveLength(3);
  expect(fullPreview?.items[1].node.closingElement).toBeDefined();
  expect(fullPreview?.items[1].node.closingElement).not.toBeNull();
  expect(atChildEnd?.items[1].node.closingElement).toBeNull();
  expect(parser.read(doneBody + halfEnd, false)).toEqual([]);
  expect(parser.previewJsx()).toBe(fullPreview);
  const formal = parser.read(doneBody + halfEnd + end, true);
  expect(parser.previewJsx()).toBeUndefined();
  expect(formal.map(({ line, kind, ...item }) => ({ kind, line, ...item }))).toEqual(
    fullPreview?.items.map(item => ({ ...item, blockStart })),
  );
});

it('JSON 解码后的偏移仍指向原文转义，不提前发出半个 Unicode 代理对', () => {
  const parser = new BlockSourceParser('json');
  const lead = String.raw`{"blocks":[{"jsx":"\u003cCard\u003e\u003cText \u0063ontent=\"`;
  const high = String.raw`\uD83C`;
  const low = String.raw`\uDFA8`;
  const right = String.raw`\" /\u003e`;
  const partial = lead + high + low + right;
  for (let at = lead.length; at < partial.length; at++) {
    expect(parser.read(partial.slice(0, at), false)).toEqual([]);
    expect(parser.previewJsx()?.items[0]?.node.children).toEqual([]);
  }
  expect(parser.read(partial, false)).toEqual([]);
  expect(parser.previewJsx()).toMatchObject({
    end: partial.length,
    items: [{ node: { children: [{ openingElement: { attributes: [{
      start: lead.indexOf('\\u0063ontent'), value: { value: '🎨' },
    }] } }] } }],
  });
  expect(parser.read(partial + '</Card>"}]}', true)).toHaveLength(1);
  expect(parser.previewJsx()).toBeUndefined();
});

it.each(protocols)('%s 等待完整属性与 Babel 表达式，封口后才记录坏尾部', protocol => {
  const parser = new BlockSourceParser(protocol, true);
  const { prefix, frame, halfEnd, end, blockStart } = envelope(protocol);
  let body = '<Card><Text content="可见" />';
  parser.read(prefix + frame(body), false);
  const visible = parser.previewJsx();
  expect(visible?.items[0].node.children).toHaveLength(1);
  for (const part of ['{true && "', '}>', '"', '}', '<Text content={1 >', ' 2}', ' />']) {
    body += part;
    expect(parser.read(prefix + frame(body), false)).toEqual([]);
    const preview = parser.previewJsx();
    if (part === '"' || part === '}>' || part.startsWith('{')) expect(preview).toBe(visible);
  }
  const completeChildren = parser.previewJsx();
  expect(completeChildren?.items[0].node.children.map(child => child.type)).toEqual([
    'JSXElement', 'JSXExpressionContainer', 'JSXElement',
  ]);
  body += '</Wrong>';
  expect(parser.read(prefix + frame(body) + halfEnd, false)).toEqual([]);
  expect(parser.previewJsx()).toBe(completeChildren);
  expect(parser.read(prefix + frame(body) + halfEnd + end, true)).toMatchObject([
    { kind: 'script', fault: { kind: 'jsx', blockStart } },
  ]);
  expect(parser.previewJsx()).toBeUndefined();
});

it.each(protocols)('%s 分段正文与重复前缀不会反复请求 Babel 解析', protocol => {
  const parser = new BlockSourceParser(protocol);
  const { prefix, frame } = envelope(protocol);
  const lead = prefix + frame('<Card><Divider /><Text>');
  parser.read(lead, false);
  const first = parser.previewJsx();
  const calls = vi.mocked(parseExpression).mock.calls.length;
  const text = '连续正文'.repeat(256);
  for (let end = 1; end <= text.length; end++) {
    parser.read(lead + text.slice(0, end), false);
    expect(parser.previewJsx()).toBe(first);
  }
  expect(vi.mocked(parseExpression)).toHaveBeenCalledTimes(calls);
  parser.read(lead + text + '</Text>', false);
  expect(parser.previewJsx()?.items[0].node.children).toHaveLength(2);
  expect(vi.mocked(parseExpression).mock.calls.length - calls).toBe(1);
});

it.each(protocols)('%s 保留正式 JSX 深度和协议封口限制', protocol => {
  const parser = new BlockSourceParser(protocol);
  const { prefix, frame, halfEnd, end } = envelope(protocol);
  const leaf = '<Text content="就绪" />';
  const tooDeep = '<Card>'.repeat(64) + leaf + '</Card>'.repeat(64);
  expect(parser.read(prefix + frame(tooDeep), false)).toEqual([]);
  expect(parser.previewJsx()?.items[0].node.end).toBe(prefix.length + 64 * '<Card>'.length);
  expect(() => parser.read(prefix + frame(tooDeep) + halfEnd + end, true)).toThrow(SourceError);

  const missingEnvelope = new BlockSourceParser(protocol);
  expect(missingEnvelope.read(prefix + frame('<Card>' + leaf + '</Card>'), false)).toEqual([]);
  expect(missingEnvelope.previewJsx()?.items).toHaveLength(1);
  expect(() => missingEnvelope.read(prefix + frame('<Card>' + leaf + '</Card>'), true)).toThrow(SourceProtocolError);
  expect(missingEnvelope.previewJsx()).toBeUndefined();
});

it.each(protocols)('%s 合并检查点期间只扫描边界，选中后才解析整个前缀', protocol => {
  const parser = new BlockSourceParser(protocol);
  const { prefix, frame, blockStart } = envelope(protocol);
  let body = '<Card><Divider />';
  parser.read(prefix + frame(body), false);
  const first = parser.previewJsx();
  const fullParses = () => vi.mocked(parseExpression).mock.calls.filter(([text]) => text.startsWith('<><Card>')).length;
  const count = fullParses();
  const defer = vi.fn(() => false);
  for (let i = 0; i < 128; i++) {
    body += `<Text content="段 ${i}" />`;
    parser.read(prefix + frame(body), false);
    expect(parser.previewJsx(defer)).toBe(first);
  }
  expect(defer).toHaveBeenLastCalledWith({ blockStart, end: prefix.length + frame(body).length, control: false, group: false });
  expect(fullParses()).toBe(count);
  body += '<Slider label="数量" value={amount} onChange={setAmount} />';
  parser.read(prefix + frame(body), false);
  const publish = vi.fn(({ control }: { control: boolean }) => control);
  const ready = parser.previewJsx(publish);
  expect(publish).toHaveBeenCalledWith({ blockStart, end: prefix.length + frame(body).length, control: true, group: false });
  expect(ready?.items[0].node.children).toHaveLength(130);
  expect(fullParses()).toBe(count + 1);
  expect(parser.previewJsx(publish)).toBe(ready);
  expect(publish).toHaveBeenCalledTimes(1);
});

it('临时闭合的成组组件不标记为就绪，真实闭合后才报告新组', () => {
  const parser = new BlockSourceParser('cfg');
  const source = '@@jsx\n<Card><Tabs label="设置"><Text>面板</Text>';
  const defer = vi.fn(() => false);
  parser.read(source, false);
  expect(parser.previewJsx(defer)).toBeUndefined();
  expect(defer).toHaveBeenCalledWith({ blockStart: 0, end: source.length, control: false, group: false });

  parser.read(source + '</Tabs>', false);
  const publish = vi.fn(({ group }: { group: boolean }) => group);
  expect(parser.previewJsx(publish)?.items[0].node.children).toHaveLength(1);
  expect(publish).toHaveBeenCalledWith({ blockStart: 0, end: source.length + '</Tabs>'.length, control: true, group: true });
});

it.each(protocols)('%s 达到候选边界探测预算后只保留前缀，封口时仍解析完整块', protocol => {
  const parser = new BlockSourceParser(protocol);
  const { prefix, frame, halfEnd, end } = envelope(protocol);
  const first = '<Card><Divider />';
  const partial = prefix + frame(first + '<Text content="' + '>'.repeat(1500));
  expect(parser.read(partial, false)).toEqual([]);
  const preview = parser.previewJsx();
  expect(preview?.end).toBe(prefix.length + frame(first).length);
  expect(preview?.items[0].node.children).toHaveLength(1);

  const complete = partial + frame('" /></Card>');
  expect(parser.read(complete, false)).toEqual([]);
  expect(parser.previewJsx()).toBe(preview);
  expect(parser.read(complete + halfEnd + end, true)).toMatchObject([
    { kind: 'jsx', node: { children: [{ type: 'JSXElement' }, { type: 'JSXElement' }] } },
  ]);
  expect(parser.previewJsx()).toBeUndefined();
});
