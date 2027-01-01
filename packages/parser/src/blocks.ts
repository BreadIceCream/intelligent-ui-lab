import type { ModelProtocol } from '@iui/protocol';
import { SourceProtocolError, type SourceProtocolCode } from './source-error';

export type BlockProtocol = Exclude<ModelProtocol, 'legacy'>;
type BlockKind = 'md' | 'js' | 'jsx';
type BlockBody = { content: string; start: number; end: number; offsets?: number[] };
export type SourceBlock = BlockBody & { kind: BlockKind; blockStart: number };
export type MarkdownCursor = { block: number; length: number };
type JsxCursor = { blockStart: number; length: number };
type JsxPrefix = Omit<BlockBody, 'content'> & { blockStart: number; delta: string };

type Wait = { type: 'wait'; code?: SourceProtocolCode };
type Reader<T> = Generator<Wait, T, void>;
type BlockReader = Generator<Wait | { type: 'block'; block: SourceBlock }, never, void>;

const cfgTags = ['md\n', 'js\n', 'jsx\n'] as const;
const jsonEscapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const cfgOpening = 'protocol.cfg-opening';
const cfgClosing = 'protocol.cfg-closing';
const jsonRoot = 'protocol.json-root';
const jsonBlock = 'protocol.json-block';
const jsonString = 'protocol.json-string';
const emptyBody = 'protocol.empty-body';
const loneSurrogate = /[\uD800-\uDFFF]/u;

// 调用方传入逐步增长的原文前缀，读到末尾时暂停，新片段到达后从同一字符继续。
export class BlockDecoder {
  #source = '';
  #offset = 0;
  readonly #lineStarts = [0];
  readonly #reader: BlockReader;
  #error?: SourceProtocolError;
  #markdownBlock = 0;
  #markdown?: (offset: number) => string;
  #jsx?: { blockStart: number; read: (offset: number) => JsxPrefix };

  constructor(protocol: BlockProtocol) {
    this.#reader = protocol === 'cfg' ? this.#readCfg() : this.#readJson();
  }

  position(index: number) {
    let first = 0;
    let last = this.#lineStarts.length;
    while (first + 1 < last) {
      const middle = (first + last) >>> 1;
      if (this.#lineStarts[middle] > index) last = middle;
      else first = middle;
    }
    return { index, line: first + 1, column: index - this.#lineStarts[first] };
  }

  markdownDelta(cursor?: MarkdownCursor) {
    if (!this.#markdown) return;
    const block = this.#markdownBlock;
    const offset = cursor?.block === block ? cursor.length : 0;
    const text = this.#markdown(offset);
    // Unicode 模式只匹配没有配对的码元。保留连续前缀，等齐后才能继续。
    const split = text.search(loneSurrogate);
    const delta = split < 0 ? text : text.slice(0, split);
    if (delta) return { block, offset, delta };
  }

  jsxPrefix(cursor?: JsxCursor): JsxPrefix | undefined {
    if (!this.#jsx) return;
    const offset = cursor?.blockStart === this.#jsx.blockStart ? cursor.length : 0;
    const prefix = this.#jsx.read(offset);
    const split = prefix.delta.search(loneSurrogate);
    if (split >= 0) {
      const boundary = offset + split;
      prefix.end = prefix.offsets?.[boundary] ?? prefix.start + boundary;
      prefix.delta = prefix.delta.slice(0, split);
    }
    return prefix;
  }

  read(source: string, final: boolean, emit: (block: SourceBlock) => void): void {
    if (this.#error) throw this.#error;

    const breaks = /[\r\n\u2028\u2029]/gu;
    breaks.lastIndex = this.#source.length;
    for (let match = breaks.exec(source); match; match = breaks.exec(source)) {
      if (match[0] === '\n' && source[match.index - 1] === '\r') this.#lineStarts.pop();
      this.#lineStarts.push(match.index + 1);
    }
    this.#source = source;

    for (;;) {
      const step = this.#reader.next().value;
      if (step.type === 'block') emit(step.block);
      else {
        if (final && step.code) {
          this.#markdown = undefined;
          this.#jsx = undefined;
          throw this.#formatError(step.code, this.#offset);
        }
        return;
      }
    }
  }

  #formatError(code: SourceProtocolCode, offset: number) {
    const { line, column } = this.position(offset);
    return new SourceProtocolError(line, code, column + 1, offset);
  }

  #fail(code: SourceProtocolCode, offset = this.#offset): never {
    this.#markdown = undefined;
    this.#jsx = undefined;
    this.#error = this.#formatError(code, offset);
    throw this.#error;
  }

  *#peek(code: SourceProtocolCode): Reader<string> {
    while (this.#offset === this.#source.length) yield { type: 'wait', code };
    return this.#source[this.#offset];
  }

  *#expect(text: string, code: SourceProtocolCode): Reader<void> {
    for (const expected of text) {
      if ((yield* this.#peek(code)) !== expected) this.#fail(code);
      this.#offset++;
    }
  }

  *#readCfg(): BlockReader {
    let seenBlock = false;
    for (;;) {
      while (this.#offset === this.#source.length) {
        yield { type: 'wait', code: seenBlock ? undefined : 'protocol.cfg-empty' };
      }
      const blockStart = this.#offset;
      yield* this.#expect('@@', cfgOpening);
      let tag = '';
      while (!cfgTags.some(candidate => candidate === tag)) {
        tag += yield* this.#peek(cfgOpening);
        if (!cfgTags.some(candidate => candidate.startsWith(tag))) this.#fail(cfgOpening);
        this.#offset++;
      }
      const kind = tag.slice(0, -1) as BlockKind;
      const start = this.#offset;
      let bodyEnd = start;
      if (kind === 'md') {
        this.#markdownBlock++;
        this.#markdown = offset => this.#source.slice(start + offset, bodyEnd);
      } else if (kind === 'jsx') {
        this.#jsx = { blockStart, read: offset => ({
          blockStart, start, end: bodyEnd, delta: this.#source.slice(start + offset, bodyEnd),
        }) };
      }
      for (;;) {
        const character = yield* this.#peek(cfgClosing);
        const at = this.#offset++;
        if (character !== '@' || (yield* this.#peek(cfgClosing)) !== '@') {
          // 最后一个换行可能属于块标记。单 @ 也要等下一个字符确认。
          bodyEnd = character === '\n' ? at : this.#offset;
          continue;
        }
        if (this.#source[at - 1] !== '\n') this.#fail(cfgClosing, at);
        const end = at - 1;
        if (end <= start) this.#fail(emptyBody, start);
        yield* this.#expect('@end\n', cfgClosing);
        this.#markdown = undefined;
        this.#jsx = undefined;
        seenBlock = true;
        yield { type: 'block', block: { kind, blockStart, content: this.#source.slice(start, end), start, end } };
        break;
      }
    }
  }

  #skipJsonWhitespace(): void {
    while (this.#offset < this.#source.length && ' \t\r\n'.includes(this.#source[this.#offset])) this.#offset++;
  }

  *#jsonToken(code: SourceProtocolCode): Reader<string> {
    for (;;) {
      this.#skipJsonWhitespace();
      if (this.#offset < this.#source.length) return this.#source[this.#offset];
      yield { type: 'wait', code };
    }
  }

  *#expectJson(token: string, code: SourceProtocolCode): Reader<void> {
    if ((yield* this.#jsonToken(code)) !== token) this.#fail(code);
    this.#offset++;
  }

  *#readJsonString(code: SourceProtocolCode, block?: { kind: BlockKind; blockStart: number }): Reader<BlockBody> {
    yield* this.#expectJson('"', code);
    const start = this.#offset;
    const parts: string[] = [];
    const offsets: number[] = [];
    let end = start;
    if (block?.kind === 'md') {
      this.#markdownBlock++;
      this.#markdown = offset => parts.slice(offset).join('');
    } else if (block?.kind === 'jsx') {
      const { blockStart } = block;
      this.#jsx = { blockStart, read: offset => ({ blockStart, start, end, offsets, delta: parts.slice(offset).join('') }) };
    }
    const append = (value: string, at: number) => {
      offsets.push(at);
      parts.push(value);
      end = this.#offset;
    };
    for (;;) {
      const character = yield* this.#peek(jsonString);
      const at = this.#offset++;
      if (character === '"') return { content: parts.join(''), start, end: at, offsets };
      if (character.charCodeAt(0) < 0x20) this.#fail(jsonString, at);
      if (character !== '\\') {
        append(character, at);
        continue;
      }

      const escape = yield* this.#peek(jsonString);
      if (Object.hasOwn(jsonEscapes, escape)) {
        this.#offset++;
        append(jsonEscapes[escape as keyof typeof jsonEscapes], at);
      } else if (escape === 'u') {
        this.#offset++;
        let hex = '';
        for (let i = 0; i < 4; i++) {
          const digit = yield* this.#peek(jsonString);
          if (!/[0-9a-fA-F]/u.test(digit)) this.#fail(jsonString);
          hex += digit;
          this.#offset++;
        }
        append(String.fromCharCode(Number.parseInt(hex, 16)), at);
      } else {
        this.#fail(jsonString);
      }
    }
  }

  *#readJson(): BlockReader {
    yield* this.#expectJson('{', jsonRoot);
    const name = yield* this.#readJsonString(jsonRoot);
    if (name.content !== 'blocks') this.#fail(jsonRoot, name.start);
    yield* this.#expectJson(':', jsonRoot);
    yield* this.#expectJson('[', jsonRoot);
    for (;;) {
      yield* this.#expectJson('{', 'protocol.json-block-list');
      const blockStart = this.#offset - 1;
      const key = yield* this.#readJsonString(jsonBlock);
      const kind = key.content;
      if (kind !== 'md' && kind !== 'js' && kind !== 'jsx') this.#fail(jsonBlock, key.start);
      yield* this.#expectJson(':', jsonBlock);
      const body = yield* this.#readJsonString(jsonBlock, { kind, blockStart });
      if (!body.content) this.#fail(emptyBody, body.start);
      yield* this.#expectJson('}', jsonBlock);
      this.#markdown = undefined;
      this.#jsx = undefined;
      yield { type: 'block', block: { ...body, kind, blockStart } };
      if ((yield* this.#jsonToken(jsonRoot)) === ']') {
        this.#offset++;
        break;
      }
      yield* this.#expectJson(',', jsonRoot);
    }
    yield* this.#expectJson('}', jsonRoot);
    for (;;) {
      this.#skipJsonWhitespace();
      if (this.#offset !== this.#source.length) this.#fail('protocol.json-trailing-content');
      yield { type: 'wait' };
    }
  }
}

export function validateBlockProtocol(source: string, protocol: BlockProtocol): void {
  new BlockDecoder(protocol).read(source, true, () => {});
}
