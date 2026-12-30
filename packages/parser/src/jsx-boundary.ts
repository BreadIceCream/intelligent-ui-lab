import { parseExpression, type ParserOptions } from '@babel/parser';
import { componentMetadata, type UINode } from '@iui/protocol';

export const jsxOptions: ParserOptions = { plugins: ['jsx'], attachComment: false };
export const maxJsxDepth = 64;
const maxJsxProbeUnits = 512 * 1024;
const fragmentOpening = /^<\s*$/u;

type OpenTag = { name: string; container: boolean; depth: number; parent?: OpenTag };
type Checkpoint = { end: number; control: boolean; group: boolean; open?: OpenTag };
type Stop = { kind: 'closing' | 'outside' | 'depth' | 'budget' | 'recursion'; at: number };

export function closingTags(open?: OpenTag): string {
  let suffix = '';
  for (let tag = open; tag; tag = tag.parent) suffix += `</${tag.name}>`;
  return suffix;
}

function componentFor(name: string) {
  return Object.hasOwn(componentMetadata, name) ? componentMetadata[name as UINode['type']] : undefined;
}

// 仅寻找 JSX 内容边界。Babel 确认候选属性、完整表达式及最终 AST。
export class JsxBoundaryScanner {
  checkpoint?: Checkpoint;
  stop?: Stop;
  #cursor: number;
  #nextProbe: number;
  #open?: OpenTag;
  #probeUnits = 0;
  #control = false;
  #group = false;

  constructor(start = 0, private readonly multipleRoots = false) {
    this.#cursor = this.#nextProbe = start;
  }

  read(source: string): void {
    while (this.#cursor < source.length && !this.stop) {
      const progress = this.#advance(source);
      if (progress === 'wait') break;
      if (progress === 'text') continue;
      if (!this.#open || this.#open.container) {
        this.checkpoint = { end: this.#cursor, control: this.#control, group: this.#group, open: this.#open };
      }
      if (!this.#open && !this.multipleRoots) break;
    }
  }

  #advance(source: string): 'boundary' | 'text' | 'wait' {
    const cursor = this.#cursor;
    const char = source[cursor];
    let end: number | undefined;
    if (source.startsWith('</', cursor)) {
      end = this.#findEnd(source, '>', at => at + 1);
      if (end === undefined) return 'wait';
      const name = source.slice(cursor + 2, end - 1).replace(/\s+/gu, '');
      if (!this.#open || this.#open.name !== name) {
        this.stop = { kind: 'closing', at: end };
        return 'wait';
      }
      this.#open = this.#open.parent;
      this.#noteClosed(name);
    } else if (char === '<') {
      const depth = (this.#open?.depth ?? 0) + 1;
      if (depth > maxJsxDepth) {
        this.stop = { kind: 'depth', at: cursor };
        return 'wait';
      }
      const tag = this.#findEnd(source, '>', at => this.#openingTag(source, at));
      if (!tag) return 'wait';
      ({ end } = tag);
      if (tag.selfClosing) this.#noteClosed(tag.name);
      else {
        const container = (this.multipleRoots && tag.name === '') || componentFor(tag.name)?.container === true;
        this.#open = { name: tag.name, depth, container: container && (this.#open?.container ?? true), parent: this.#open };
      }
    } else if (char === '{' && this.#open) {
      end = this.#findEnd(source, '}', at =>
        this.#probe('<>' + source.slice(cursor, at + 1) + '</>')?.type === 'JSXFragment' ? at + 1 : undefined,
      );
      if (end === undefined) return 'wait';
    } else {
      if (!this.#open && (!this.multipleRoots || char.trim())) {
        this.stop = { kind: 'outside', at: cursor };
        return 'wait';
      }
      this.#cursor = cursor + 1;
      return 'text';
    }
    this.#cursor = this.#nextProbe = end;
    return 'boundary';
  }

  #noteClosed(name: string): void {
    if (this.multipleRoots && (!this.#control || !this.#group) && (!this.#open || this.#open.container)) {
      const component = componentFor(name);
      this.#control ||= component?.control !== undefined;
      this.#group ||= component?.requiresCompleteChildren === true;
    }
  }

  #findEnd<Result>(source: string, delimiter: string, inspect: (at: number) => Result | undefined): Result | undefined {
    // 一个开放标签或表达式跨片段时，只探测后来出现的候选结束字符。
    let at = source.indexOf(delimiter, Math.max(this.#cursor, this.#nextProbe));
    while (at !== -1) {
      const match = inspect(at);
      if (match !== undefined || this.stop) return match;
      at = source.indexOf(delimiter, at + 1);
    }
    this.#nextProbe = source.length;
    return undefined;
  }

  #openingTag(source: string, at: number) {
    const tag = source.slice(this.#cursor, at);
    const end = at + 1;
    if (fragmentOpening.test(tag)) return { end, name: '', selfClosing: false };
    const selfClosing = tag.endsWith('/');
    const node = this.#probe(tag + (selfClosing ? '>' : '/>'));
    if (node?.type !== 'JSXElement') return;
    const name = node.openingElement.name;
    return { end, name: tag.slice(name.start!, name.end!).replace(/\s+/gu, ''), selfClosing };
  }

  #probe(text: string) {
    this.#probeUnits += text.length;
    if (this.#probeUnits > maxJsxProbeUnits) {
      this.stop = { kind: 'budget', at: this.#cursor };
      return;
    }
    try {
      return parseExpression(text, jsxOptions);
    } catch (error) {
      if (error instanceof RangeError) {
        this.stop = { kind: 'recursion', at: this.#cursor };
      } else if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }
}
