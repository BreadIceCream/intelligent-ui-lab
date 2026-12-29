import type { ModelProtocol } from '@iui/protocol';
import { SourceProtocolError } from './source-error';

export type BlockProtocol = Exclude<ModelProtocol, 'legacy'>;
type BlockKind = 'md' | 'js' | 'jsx';
type BlockBody = { content: string; start: number; end: number; offsets?: number[] };
export type SourceBlock = BlockBody & { kind: BlockKind; blockStart: number };
export type MarkdownCursor = { block: number; length: number };

type Wait = { type: 'wait'; message?: string };
type Reader<T> = Generator<Wait, T, void>;
type BlockReader = Generator<Wait | { type: 'block'; block: SourceBlock }, never, void>;

const cfgTags = ['md\n', 'js\n', 'jsx\n'] as const;
const jsonEscapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const cfgOpening = 'CFG 内容块必须以 @@md、@@js 或 @@jsx 开始，标记后需要换行';
const cfgClosing = 'CFG 内容块需要以换行、@@end 和换行结束';
const jsonRoot = 'JSON 输出必须是只含 blocks 数组的对象';
const jsonBlock = 'JSON 内容块必须只含一个 md、js 或 jsx 字符串字段';
const jsonString = 'JSON 字符串没有正确闭合或含无效转义';
const emptyBody = '内容块正文不能为空';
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
        if (final && step.message) {
          this.#markdown = undefined;
          throw this.#formatError(step.message, this.#offset);
        }
        return;
      }
    }
  }

  #formatError(message: string, offset: number) {
    const { line, column } = this.position(offset);
    return new SourceProtocolError(line, message, column + 1, offset);
  }

  #fail(message: string, offset = this.#offset): never {
    this.#markdown = undefined;
    this.#error = this.#formatError(message, offset);
    throw this.#error;
  }

  *#peek(message: string): Reader<string> {
    while (this.#offset === this.#source.length) yield { type: 'wait', message };
    return this.#source[this.#offset];
  }

  *#expect(text: string, message: string): Reader<void> {
    for (const expected of text) {
      if ((yield* this.#peek(message)) !== expected) this.#fail(message);
      this.#offset++;
    }
  }

  *#readCfg(): BlockReader {
    let seenBlock = false;
    for (;;) {
      while (this.#offset === this.#source.length) {
        yield { type: 'wait', message: seenBlock ? undefined : 'CFG 输出至少需要一个内容块' };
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
        seenBlock = true;
        yield { type: 'block', block: { kind, blockStart, content: this.#source.slice(start, end), start, end } };
        break;
      }
    }
  }

  #skipJsonWhitespace(): void {
    while (this.#offset < this.#source.length && ' \t\r\n'.includes(this.#source[this.#offset])) this.#offset++;
  }

  *#jsonToken(message: string): Reader<string> {
    for (;;) {
      this.#skipJsonWhitespace();
      if (this.#offset < this.#source.length) return this.#source[this.#offset];
      yield { type: 'wait', message };
    }
  }

  *#expectJson(token: string, message: string): Reader<void> {
    if ((yield* this.#jsonToken(message)) !== token) this.#fail(message);
    this.#offset++;
  }

  *#readJsonString(message: string, markdown = false): Reader<BlockBody> {
    yield* this.#expectJson('"', message);
    const start = this.#offset;
    const parts: string[] = [];
    const offsets: number[] = [];
    if (markdown) {
      this.#markdownBlock++;
      this.#markdown = offset => parts.slice(offset).join('');
    }
    for (;;) {
      const character = yield* this.#peek(jsonString);
      const at = this.#offset++;
      if (character === '"') return { content: parts.join(''), start, end: at, offsets };
      if (character.charCodeAt(0) < 0x20) this.#fail(jsonString, at);
      offsets.push(at);
      if (character !== '\\') {
        parts.push(character);
        continue;
      }

      const escape = yield* this.#peek(jsonString);
      if (Object.hasOwn(jsonEscapes, escape)) {
        parts.push(jsonEscapes[escape as keyof typeof jsonEscapes]);
        this.#offset++;
      } else if (escape === 'u') {
        this.#offset++;
        let hex = '';
        for (let i = 0; i < 4; i++) {
          const digit = yield* this.#peek(jsonString);
          if (!/[0-9a-fA-F]/u.test(digit)) this.#fail(jsonString);
          hex += digit;
          this.#offset++;
        }
        parts.push(String.fromCharCode(Number.parseInt(hex, 16)));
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
      yield* this.#expectJson('{', 'JSON blocks 数组需要非空的内容块，块之间用逗号分隔');
      const blockStart = this.#offset - 1;
      const key = yield* this.#readJsonString(jsonBlock);
      const kind = key.content;
      if (kind !== 'md' && kind !== 'js' && kind !== 'jsx') this.#fail(jsonBlock, key.start);
      yield* this.#expectJson(':', jsonBlock);
      const body = yield* this.#readJsonString(jsonBlock, kind === 'md');
      if (!body.content) this.#fail(emptyBody, body.start);
      yield* this.#expectJson('}', jsonBlock);
      this.#markdown = undefined;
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
      if (this.#offset !== this.#source.length) this.#fail('JSON 对象后不允许附加内容');
      yield { type: 'wait' };
    }
  }
}

export function validateBlockProtocol(source: string, protocol: BlockProtocol): void {
  new BlockDecoder(protocol).read(source, true, () => {});
}
