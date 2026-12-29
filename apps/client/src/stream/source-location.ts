export type SourceLocation = { line: number; column?: number };

function* lineRanges(text: string) {
  if (!text) return;
  let start = 0;
  // 与编译器使用相同的行结束符，保留原文的每个字符。
  for (const match of text.matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    yield { start, end: match.index };
    start = match.index + match[0].length;
  }
  yield { start, end: text.length };
}

export function sourceLineRanges(text: string) {
  return Array.from(lineRanges(text));
}

export function sourcePosition({ line, column }: SourceLocation) {
  return `第 ${line} 行${column === undefined ? '' : `第 ${column} 列`}`;
}

export function sourceLocationAt(lines: Readonly<ReturnType<typeof sourceLineRanges>>, offset: number): SourceLocation | undefined {
  const index = lines.findIndex(({ start, end }) => start <= offset && offset <= end);
  if (index < 0) return;
  return { line: index + 1, column: offset - lines[index].start + 1 };
}

export function hasSourceCharacter(text: string, position: { line: number; column: number }): boolean {
  let line = 0;
  for (const { start, end } of lineRanges(text)) {
    if (++line !== position.line) continue;
    const offset = start + position.column - 1;
    if (offset < start || offset >= end) return false;
    // 列以 UTF-16 计数，可定位代理对的开头。
    return !(/[\uD800-\uDBFF]/u.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/u.test(text.charAt(offset)));
  }
  return false;
}
