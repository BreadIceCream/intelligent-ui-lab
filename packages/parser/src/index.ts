import { parse, parseExpression, type ParseError } from '@babel/parser';
import { VISITOR_KEYS, type JSXElement, type JSXFragment, type Node, type Statement } from '@babel/types';
import type { RepairRecord } from '@iui/protocol';
import { BlockDecoder, type BlockProtocol, type MarkdownCursor, type SourceBlock } from './blocks';
import { JsxBoundaryScanner, closingTags, jsxOptions, maxJsxDepth } from './jsx-boundary';
import { repairTemplateDelimiter } from './script-recovery';
import { SourceError } from './source-error';

export { validateBlockProtocol, type MarkdownCursor } from './blocks';
export { SourceError, SourceProtocolError, sourceProtocolMessages, type SourceDiagnosticCode } from './source-error';

// 区间使用原文 UTF-16 偏移，左闭右开。正文已解码，行列从 1 开始。
export type SourceFault = {
  kind: 'js' | 'jsx';
  blockStart?: number;
  start: number;
  end: number;
  content: string;
  line: number;
  column: number;
  errorLine: number;
  errorColumn: number;
};

export type SourceItem = { line: number } & (
  | { kind: 'markdown'; content: string; maskedLiveFence?: number }
  | { kind: 'script'; body: Statement[]; fault?: SourceFault; repair?: RepairRecord }
  | { kind: 'jsx'; node: JSXElement; blockStart?: number }
);

const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
const liveInfo = /^[ \t]*js[ \t]+live[ \t]*$/u;
const whitespace = /^[ \t]*$/u;
const jsxStart = /^ {0,3}<(?:\/?[\p{ID_Start}_$]|\/?[ \t]*>)/u;
const possibleJsxStart = /^ {0,3}<\/?[ \t]*$/u;
const possibleIndent = /^ {0,3}$/u;
const uriAutolink = /^ {0,3}<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\u0000-\u0020]*>/u;
const emailAutolink = /^ {0,3}<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*>/u;
const fragmentOpener = '<>';
const invalidJsxBlock = 'JSX 块只允许组件元素、无属性片段和空白';

class SourceSyntaxError extends SourceError {}

function possibleLiveOpener(text: string): boolean {
  const match = /^ {0,3}(`{1,3})([^`]*)$/u.exec(text);
  if (!match) return false;
  const [, marker, info] = match;
  return marker.length === 3 ? 'js live'.startsWith(info.trim().replace(/[ \t]+/gu, ' ')) : info === '';
}

function syntaxError(error: unknown, line: number): never {
  if (error instanceof SyntaxError) {
    const { loc, message, pos, reasonCode } = error as ParseError;
    const code = reasonCode === 'MissingClosingTagElement' || reasonCode === 'MissingClosingTagFragment'
      ? 'parse.jsx-unclosed' : undefined;
    throw new SourceSyntaxError(loc?.line ?? line, message.replace(/ \(\d+:\d+\)$/u, ''), loc && loc.column + 1, pos, code);
  }
  if (error instanceof RangeError) throw new SourceError(line, '语法嵌套过深', undefined, undefined, 'parse.syntax-limit');
  throw error;
}

type Position = ReturnType<BlockDecoder['position']>;
type ParsedScript = { body: Statement[]; repairPosition?: Position };

function parseScript(source: string, start: number, end: number, line: number, recover: boolean): ParsedScript {
  const content = source.slice(start, end);
  function parseStrict(text: string): Statement[] {
    const { program } = parse(text, {
      ...jsxOptions, sourceType: 'module', startLine: line, startIndex: start, startColumn: 0,
    });
    const preamble = program.interpreter ?? program.directives[0];
    if (preamble) {
      throw new SourceError(preamble.loc?.start.line ?? line, '执行块不支持解释器指令或 JavaScript 指令序言',
        undefined, preamble.start ?? undefined);
    }
    return program.body;
  }
  try {
    return { body: parseStrict(content) };
  } catch (error) {
    const repaired = recover ? repairTemplateDelimiter(content, start, error, parseStrict) : undefined;
    if (repaired) return repaired;
    return syntaxError(error, line);
  }
}

function templateRepair(position: Position, end: number): RepairRecord {
  return {
    method: 'local', code: 'syntax.template-delimiter', replacement: '`',
    start: position.index, end, line: position.line, column: position.column + 1,
  };
}

function parseJsx(text: string, start: number, line: number, column: number): JSXElement {
  try {
    const expression = parseExpression(text, {
      ...jsxOptions, startLine: line, startIndex: start, startColumn: column,
    });
    if (expression.type !== 'JSXElement') {
      throw new SourceSyntaxError(line, '需要独立的 JSX 组件元素', undefined, expression.start ?? undefined);
    }
    return expression;
  } catch (error) {
    return syntaxError(error, line);
  }
}

function mapLocations(roots: Node[], position: (offset: number) => Position): void {
  const pending = roots.map(node => ({ node, depth: 0 }));
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    const nested = depth + Number(node.type === 'JSXElement' || node.type === 'JSXFragment');
    if (nested > maxJsxDepth) {
      throw new SourceError(1, 'JSX 最多允许 64 层嵌套', undefined, node.start ?? undefined, 'parse.syntax-limit');
    }
    if (node.start != null && node.end != null) {
      const start = position(node.start);
      const end = position(node.end);
      node.start = start.index;
      node.end = end.index;
      if (node.loc) node.loc = { ...node.loc, start, end };
    }
    for (const key of VISITOR_KEYS[node.type]) {
      const child = node[key as keyof Node] as Node | (Node | null)[] | null | undefined;
      if (Array.isArray(child)) {
        for (const next of child) if (next) pending.push({ node: next, depth: nested });
      } else if (child) {
        pending.push({ node: child, depth: nested });
      }
    }
  }
}

function parseJsxBlock(content: string, position: (offset: number) => Position, suffix = ''): JSXElement[] {
  const boundary = fragmentOpener.length + content.length;
  const wrapped = `${fragmentOpener}${content}${suffix}</>`;
  try {
    const outer = parseExpression(wrapped, jsxOptions);
    if (outer.type !== 'JSXFragment' || outer.closingFragment.start !== boundary + suffix.length) {
      const offset = outer.type === 'JSXFragment' ? outer.closingFragment.start : outer.start;
      throw new SourceSyntaxError(1, invalidJsxBlock, undefined, offset ?? undefined);
    }

    const pending: (JSXElement | JSXFragment)[] = [outer];
    while (pending.length) {
      const parent = pending.pop()!;
      if (parent.type === 'JSXElement' && parent.closingElement?.start != null && parent.closingElement.start >= boundary) {
        // 合成标签只用于让 Babel 读出树。组件位置止于真实的检查点，透明片段会被展开。
        parent.closingElement = null;
        parent.end = boundary;
      }
      for (const child of parent.children) {
        if (child.type === 'JSXElement' || child.type === 'JSXFragment') pending.push(child);
        else if (parent.type === 'JSXFragment'
          && (child.type !== 'JSXText' || wrapped.slice(child.start!, child.end!).trim())) {
          throw new SourceSyntaxError(1, invalidJsxBlock, undefined, child.start ?? undefined);
        }
      }
    }

    // 深度包含显式片段，但不包含供 Babel 识别并列根的合成片段。
    mapLocations(outer.children, position);
    function flattenElement(element: JSXElement): JSXElement {
      element.children = element.children.flatMap((child): JSXElement['children'] => {
        if (child.type === 'JSXFragment') return fragmentElements(child);
        return [child.type === 'JSXElement' ? flattenElement(child) : child];
      });
      return element;
    }
    function fragmentElements(fragment: JSXFragment): JSXElement[] {
      return fragment.children.flatMap(child => {
        if (child.type === 'JSXFragment') return fragmentElements(child);
        return child.type === 'JSXElement' ? [flattenElement(child)] : [];
      });
    }
    return fragmentElements(outer);
  } catch (error) {
    return syntaxError(error, 1);
  }
}

type JsxItem = Extract<SourceItem, { kind: 'jsx' }>;
type JsxPreviewBoundary = { blockStart: number; end: number };
export type JsxPreviewCandidate = JsxPreviewBoundary & { control: boolean; group: boolean };
export type JsxPreview = JsxPreviewBoundary & { items: JsxItem[] };
type OpenJsx = {
  blockStart: number;
  content: string;
  scanner: JsxBoundaryScanner;
  attempted?: number;
  preview?: JsxPreview;
};

function parseBlock(block: SourceBlock, decoder: BlockDecoder, recover: boolean): SourceItem[] {
  const { kind, content, start, end, offsets } = block;
  // JSON 转义可以用多个原文字符表示一个解码后的 UTF-16 码元。
  const position = (offset: number) => {
    const bodyOffset = kind === 'jsx' ? Math.max(0, Math.min(content.length, offset - fragmentOpener.length)) : offset;
    return decoder.position(offsets ? offsets[bodyOffset] ?? end : start + bodyOffset);
  };
  const { line, column } = decoder.position(start);
  if (kind === 'md') return [{ kind: 'markdown', line, content }];
  try {
    if (kind === 'js') {
      const { body, repairPosition } = parseScript(content, 0, content.length, 1, recover);
      mapLocations(body, position);
      const repair = repairPosition && templateRepair(position(repairPosition.index), position(repairPosition.index + 1).index);
      return [{ kind: 'script', line, body, ...(repair && { repair }) }];
    }
    return parseJsxBlock(content, position).map(node => ({
      kind: 'jsx', line: node.loc!.start.line, node, blockStart: block.blockStart,
    }));
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    const raw = position(error.offset ?? 0);
    if (recover && error instanceof SourceSyntaxError) {
      return [{
        kind: 'script', line, body: [],
        fault: {
          kind, start, end, content, line, column: column + 1, errorLine: raw.line, errorColumn: raw.column + 1,
          ...(kind === 'jsx' && { blockStart: block.blockStart }),
        },
      }];
    }
    throw new SourceError(raw.line, error.message, raw.column + 1, raw.index, error.code);
  }
}

// 同一会话接收逐步增长的原文前缀，并保留已解析的完整内容块。
export class BlockSourceParser {
  readonly #decoder: BlockDecoder;
  readonly #items: SourceItem[] = [];
  #syntaxError?: SourceError;
  #openJsx?: OpenJsx;

  constructor(protocol: BlockProtocol, private readonly recover = false) {
    this.#decoder = new BlockDecoder(protocol);
  }

  markdownDelta(cursor?: MarkdownCursor) {
    if (!this.#syntaxError) return this.#decoder.markdownDelta(cursor);
  }

  previewJsx(mayPublish?: (boundary: JsxPreviewCandidate) => boolean): JsxPreview | undefined {
    if (this.#syntaxError) return;
    let open = this.#openJsx;
    const prefix = this.#decoder.jsxPrefix(open && { blockStart: open.blockStart, length: open.content.length });
    if (!prefix) {
      this.#openJsx = undefined;
      return;
    }
    if (!open || open.blockStart !== prefix.blockStart) {
      open = this.#openJsx = { blockStart: prefix.blockStart, content: '', scanner: new JsxBoundaryScanner(0, true) };
    }
    open.content += prefix.delta;
    // 连续正文、属性文字、半个转义和重复前缀都不能产生新的 JSX 边界。
    if (/[>}]/u.test(prefix.delta)) open.scanner.read(open.content);
    const checkpoint = open.scanner.checkpoint;
    if (!checkpoint || checkpoint.end === open.attempted) return open.preview;
    const rawOffset = (offset: number) => prefix.offsets ? prefix.offsets[offset] ?? prefix.end : prefix.start + offset;
    const boundary = { blockStart: prefix.blockStart, end: rawOffset(checkpoint.end) };
    // 让调用方合并待发布的检查点，直到选中后才构造整段 AST。
    if (mayPublish && !mayPublish({ ...boundary, control: checkpoint.control, group: checkpoint.group })) return open.preview;
    open.attempted = checkpoint.end;
    const position = (offset: number) => this.#decoder.position(rawOffset(
      Math.max(0, Math.min(checkpoint.end, offset - fragmentOpener.length)),
    ));
    try {
      const nodes = parseJsxBlock(open.content.slice(0, checkpoint.end), position, closingTags(checkpoint.open));
      if (nodes.length) {
        const items: JsxItem[] = nodes.map(node => ({ kind: 'jsx', line: node.loc!.start.line, node }));
        open.preview = { ...boundary, items };
      }
    } catch (error) {
      // 开放块可能还会继续。包络封口后，才由正式解析决定如何诊断或隔离。
      if (!(error instanceof SourceError)) throw error;
    }
    return open.preview;
  }

  read(source: string, final: boolean): SourceItem[] {
    if (this.#syntaxError) throw this.#syntaxError;
    this.#decoder.read(source, final, block => {
      if (block.kind === 'jsx') this.#openJsx = undefined;
      try {
        for (const item of parseBlock(block, this.#decoder, this.recover)) this.#items.push(item);
      } catch (error) {
        if (error instanceof SourceError) this.#syntaxError = error;
        throw error;
      }
    });
    return this.#items;
  }
}

function scanJsx(source: string, start: number, line: number, column: number, final: boolean) {
  const scanner = new JsxBoundaryScanner(start);
  scanner.read(source);

  const { stop, checkpoint } = scanner;
  if (stop?.kind === 'closing') {
    // Babel 在不匹配的结束标签上提供准确的位置。
    parseJsx(source.slice(start, stop.at), start, line, column);
  }
  if (stop?.kind === 'budget' || stop?.kind === 'depth') {
    const errorLine = line + (source.slice(start, stop.at).match(/\r\n|[\r\n\u2028\u2029]/gu)?.length ?? 0);
    throw new SourceError(errorLine, stop.kind === 'budget' ? 'JSX 语法扫描超过预算' : 'JSX 最多允许 64 层嵌套',
      undefined, undefined, 'parse.syntax-limit');
  }
  if (stop?.kind === 'recursion') throw new SourceError(line, '语法嵌套过深', undefined, undefined, 'parse.syntax-limit');
  if (checkpoint && !checkpoint.open) {
    return { node: parseJsx(source.slice(start, checkpoint.end), start, line, column), end: checkpoint.end };
  }
  if (final) {
    parseJsx(source.slice(start), start, line, column);
    throw new SourceError(line, 'JSX 组件未闭合', undefined, undefined, 'parse.jsx-unclosed');
  }
  if (!checkpoint) return;

  const node = parseJsx(source.slice(start, checkpoint.end) + closingTags(checkpoint.open), start, line, column);
  // 临时结束标签只用于获得 AST。实际节点范围止于源文边界。
  const synthetic: JSXElement[] = [];
  for (let tail = node; tail.closingElement && tail.closingElement.start! >= checkpoint.end;) {
    synthetic.push(tail);
    const child = tail.children.at(-1);
    if (child?.type !== 'JSXElement') break;
    tail = child;
  }
  const end = synthetic.at(-1)?.closingElement?.loc?.start;
  for (const element of synthetic) {
    element.closingElement = null;
    element.end = checkpoint.end;
    if (element.loc && end) element.loc.end = end;
  }
  return { node };
}

function appendMarkdown(items: SourceItem[], content: string, line: number): void {
  const tail = items.at(-1);
  if (tail?.kind === 'markdown') tail.content += content;
  else items.push({ kind: 'markdown', line, content });
}

function sourceLines(source: string) {
  const lines: { start: number; text: string; end: number; terminated: boolean }[] = [];
  let start = 0;
  for (const match of source.matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    const end = match.index + match[0].length;
    lines.push({ start, text: source.slice(start, match.index), end, terminated: true });
    start = end;
  }
  if (start < source.length) lines.push({ start, text: source.slice(start), end: source.length, terminated: false });
  return lines;
}

export function parseSource(source: string, final: boolean, recover = false): SourceItem[] {
  const items: SourceItem[] = [];
  const lines = sourceLines(source);
  let live: { line: number; start: number } | undefined;
  let example: { marker: string; line: number } | undefined;

  for (let index = 0; index < lines.length; index++) {
    const { start, text, end, terminated } = lines[index];
    const line = index + 1;
    const fence = fenceLine.exec(text);
    if (live) {
      if ((terminated || final) && fence?.[1] === '```' && whitespace.test(fence[2])) {
        const { line: openerLine, start: bodyStart } = live;
        const bodyLine = openerLine + 1;
        try {
          const { body, repairPosition } = parseScript(source, bodyStart, start, bodyLine, recover);
          const repair = repairPosition && templateRepair(repairPosition, repairPosition.index + 1);
          items.push({ kind: 'script', line: openerLine, body, ...(repair && { repair }) });
        } catch (error) {
          if (!recover || !(error instanceof SourceSyntaxError)) throw error;
          items.push({
            kind: 'script', line: openerLine, body: [],
            fault: {
              kind: 'js', start: bodyStart, end: start, content: source.slice(bodyStart, start),
              line: bodyLine, column: 1, errorLine: error.line, errorColumn: error.column ?? 1,
            },
          });
        }
        live = undefined;
      }
      continue;
    }

    if (example) {
      if (fence?.[1].startsWith(example.marker) && whitespace.test(fence[2])) example = undefined;
      else if (fence?.[1] === '```' && liveInfo.test(fence[2])) {
        // 普通示例内的标记仅用于关联诊断，不能成为执行入口。
        const tail = items.at(-1);
        if (tail?.kind === 'markdown') tail.maskedLiveFence = example.line;
      }
    } else if (fence) {
      if (fence[1] === '```' && liveInfo.test(fence[2])) {
        if (terminated || final) live = { line, start: end };
        continue;
      }
      if (!final && !terminated && possibleLiveOpener(text)) break;
      if (fence[1][0] === '~' || !fence[2].includes('`')) example = { marker: fence[1], line };
    } else if ((jsxStart.test(text) || possibleJsxStart.test(text))
      && !uriAutolink.test(text) && !emailAutolink.test(text)) {
      const column = text.indexOf('<');
      const jsx = scanJsx(source, start + column, line, column, final);
      if (!jsx) break;
      // 流中临时补齐的 JSX 只供展示，不能作为持久源码编辑的插入点。
      items.push({ kind: 'jsx', line, node: jsx.node, ...(jsx.end !== undefined && { blockStart: start }) });
      if (jsx.end === undefined) break;
      while (lines[index].end < jsx.end) index++;
      const last = lines[index];
      if (!whitespace.test(last.text.slice(jsx.end - last.start))) {
        throw new SourceError(index + 1, 'JSX 组件结束后请另起一行', undefined, undefined, 'parse.jsx-newline');
      }
      continue;
    } else if (!final && !terminated && (possibleLiveOpener(text) || possibleIndent.test(text))) {
      break;
    }
    appendMarkdown(items, source.slice(start, end), line);
  }
  if (final && live) throw new SourceError(live.line, 'js live 围栏缺少结束行', undefined, undefined, 'parse.unclosed-fence');
  return items;
}
