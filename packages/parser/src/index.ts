type Scalar = string | number | boolean;

export type SourceItem = { line: number } & (
  | { kind: 'markdown'; content: string }
  | { kind: 'state'; name: string; value: Scalar }
  | { kind: 'derive'; name: string; expression: string }
  | { kind: 'open'; name: string; props: Record<string, unknown>; refs: Record<string, string>; selfClosing: boolean }
  | { kind: 'close'; name: string }
);

export class SourceError extends Error {
  override readonly name = 'SourceError';

  constructor(readonly line: number, message: string) {
    super(message);
  }
}

const reservedKeys = new Set(['__proto__', 'constructor', 'prototype']);
const literalNames = new Set(['true', 'false', 'null']);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const iuiInfo = /^[ \t]*iui[ \t]*$/u;
const iuiCloser = /^ {0,3}```[ \t]*$/u;
const possibleIuiOpener = /^ {0,3}(?:`{1,2}|```[ \t]*(?:i(?:u(?:i[ \t]*)?)?)?)?$/u;

function assertKey(key: string, line: number): void {
  if (reservedKeys.has(key)) throw new SourceError(line, `不能使用保留的名称 ${key}`);
}

function parseJson(text: string, line: number): unknown {
  try {
    return JSON.parse(text, (key, value: unknown) => {
      assertKey(key, line);
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new SourceError(line, 'JSON 数值必须为有限值');
      }
      return value;
    });
  } catch (error) {
    if (error instanceof SourceError) throw error;
    throw new SourceError(line, '需要合法的 JSON 字面量');
  }
}

function closingBrace(text: string, start: number, line: number): number {
  let depth = 1;
  let quoted = false;
  for (let index = start + 1; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '\\') index++;
      if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{') {
      depth++;
    } else if (character === '}') {
      depth--;
      if (depth === 0) return index;
    }
  }
  throw new SourceError(line, '属性值缺少结束花括号');
}

function parseOpeningTag(text: string, name: string, start: number, line: number): SourceItem {
  const props: Record<string, unknown> = {};
  const refs: Record<string, string> = {};
  const attribute = /[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*/uy;
  const quotedString = /"(?:[^"\\]|\\[\s\S])*"/uy;
  const tagEnd = /[ \t]*(\/?>)$/uy;
  let position = start;

  while (position < text.length) {
    tagEnd.lastIndex = position;
    const end = tagEnd.exec(text);
    if (end) return { kind: 'open', line, name, props, refs, selfClosing: end[1] === '/>' };

    attribute.lastIndex = position;
    const match = attribute.exec(text);
    if (!match) throw new SourceError(line, '需要属性赋值或标签结束符');
    const key = match[1];
    assertKey(key, line);
    if (Object.hasOwn(props, key) || Object.hasOwn(refs, key)) {
      throw new SourceError(line, `属性 ${key} 重复`);
    }
    position = attribute.lastIndex;

    if (text[position] === '{') {
      const end = closingBrace(text, position, line);
      const value = text.slice(position + 1, end).trim();
      if (identifier.test(value) && !literalNames.has(value)) {
        assertKey(value, line);
        refs[key] = value;
      } else {
        props[key] = parseJson(value, line);
      }
      position = end + 1;
    } else {
      quotedString.lastIndex = position;
      const value = quotedString.exec(text);
      if (!value) throw new SourceError(line, '属性值需要双引号或花括号');
      props[key] = parseJson(value[0], line);
      position = quotedString.lastIndex;
    }
  }

  throw new SourceError(line, '缺少标签结束符');
}

function parseStatement(text: string, line: number): SourceItem {
  const declaration = /^(state|derive)[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.+)$/su.exec(text);
  if (declaration) {
    const [, kind, name, expression] = declaration;
    assertKey(name, line);
    if (literalNames.has(name)) throw new SourceError(line, `不能使用字面量名称 ${name}`);
    if (kind === 'derive') return { kind: 'derive', line, name, expression };

    const value = parseJson(expression, line);
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return { kind: 'state', line, name, value };
    }
    throw new SourceError(line, '状态初值必须是字符串、布尔值或有限数值');
  }

  const closing = /^<\/([A-Za-z][A-Za-z0-9_]*)[ \t]*>$/u.exec(text);
  if (closing) return { kind: 'close', line, name: closing[1] };

  const opening = /^<([A-Za-z][A-Za-z0-9_]*)/u.exec(text);
  if (opening) return parseOpeningTag(text, opening[1], opening[0].length, line);
  throw new SourceError(line, '需要状态声明、派生声明或组件标签');
}

function appendMarkdown(items: SourceItem[], content: string, line: number): void {
  const tail = items.at(-1);
  if (tail?.kind === 'markdown') {
    tail.content += content;
  } else {
    items.push({ kind: 'markdown', line, content });
  }
}

export function parseSource(source: string, final: boolean): SourceItem[] {
  const items: SourceItem[] = [];
  let iuiStart: number | undefined;
  let codeFence: string | undefined;

  for (let line = 1, offset = 0; offset < source.length; line++) {
    const newline = source.indexOf('\n', offset);
    const end = newline === -1 ? source.length : newline + 1;
    const raw = source.slice(offset, end);
    const text = raw.replace(/\r?\n$/u, '');
    offset = end;

    if (newline === -1 && !final) {
      if (iuiStart === undefined && (codeFence || !possibleIuiOpener.test(text.replace(/\r$/u, '')))) {
        appendMarkdown(items, raw, line);
      }
      break;
    }

    if (iuiStart !== undefined) {
      if (iuiCloser.test(text)) {
        iuiStart = undefined;
      } else if (text.trim()) {
        items.push(parseStatement(text.trim(), line));
      }
      continue;
    }

    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/su.exec(text);
    if (fence) {
      const [, marker, info] = fence;
      if (codeFence) {
        if (marker.startsWith(codeFence) && /^[ \t]*$/u.test(info)) codeFence = undefined;
      } else if (marker === '```' && iuiInfo.test(info)) {
        iuiStart = line;
        continue;
      } else if (marker[0] === '~' || !info.includes('`')) {
        codeFence = marker;
      }
    }
    appendMarkdown(items, raw, line);
  }

  if (final && iuiStart !== undefined) throw new SourceError(iuiStart, 'iui 围栏缺少结束行');
  return items;
}
