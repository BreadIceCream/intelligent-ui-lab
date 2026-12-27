import { CopyButton } from '@iui/components';
import { useLayoutEffect, useRef } from 'react';

type LineRange = { start: number; end: number };
export type SourceLocation = { line: number; column?: number };

export function sourceLineRanges(text: string): LineRange[] {
  if (!text) return [];
  const lines: LineRange[] = [];
  let start = 0;
  // 与编译器使用相同的行结束符，保留原文的每个字符。
  for (const match of text.matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    lines.push({ start, end: match.index });
    start = match.index + match[0].length;
  }
  lines.push({ start, end: text.length });
  return lines;
}

export function sourcePosition({ line, column }: SourceLocation) {
  return `第 ${line} 行${column === undefined ? '' : `第 ${column} 列`}`;
}

export function ModelSource({ text, running, lines, selected }: {
  text: string;
  running: boolean;
  lines: readonly LineRange[];
  selected: SourceLocation | null;
}) {
  const pre = useRef<HTMLPreElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const element = pre.current;
    if (element && !selected && follow.current) element.scrollTop = element.scrollHeight;
  }, [text, selected]);
  useLayoutEffect(() => {
    if (!selected || !target.current) return;
    pre.current?.focus({ preventScroll: true });
    target.current.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [selected]);

  const range = selected && lines[selected.line - 1];
  let source = <>{text}</>;
  if (range && selected) {
    const line = text.slice(range.start, range.end);
    // Babel 的列按 UTF-16 计数。标记完整码点，避免把代理对拆开。
    const offset = selected.column === undefined ? 0 : Math.min(selected.column - 1, line.length);
    const columnEnd = offset + ((line.codePointAt(offset) ?? 0) > 0xFFFF ? 2 : 1);
    source = <>{text.slice(0, range.start)}<span
      className="model-raw-highlight" data-line={selected.line} data-column={selected.column}>
      {line.slice(0, offset)}<span className={selected.column !== undefined || !line ? 'model-raw-column' : undefined} ref={target}>
        {line.slice(offset, columnEnd)}
      </span>{line.slice(columnEnd)}
    </span>{text.slice(range.end)}</>;
  }

  return (
    <section className="model-original" aria-labelledby="model-raw-title">
      <div className="model-pane-heading">
        <h3 id="model-raw-title">原始模型响应</h3>
        <CopyButton size="sm" variant="ghost" label="复制原文" text={text} disabled={!text} />
      </div>
      {text ? (
        <pre id="model-raw" className="model-raw" ref={pre} data-testid="model-raw" tabIndex={0}
          aria-label="模型输出原文" aria-description={selected ? sourcePosition(selected) : undefined}
          onScroll={({ currentTarget: el }) => {
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16;
          }}><code>{source}</code></pre>
      ) : <p className="stream-empty">{running ? '等待模型输出…' : '未收到模型输出文本。'}</p>}
    </section>
  );
}
