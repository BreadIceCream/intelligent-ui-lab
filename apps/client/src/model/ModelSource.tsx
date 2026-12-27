import { CopyButton } from '@iui/components';
import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { AnswerRecovery } from '../stream/use-answer-stream';

type LineRange = { start: number; end: number };
export type SourceLocation = { line: number; column?: number };
export type ModelSourceView = 'raw' | 'effective' | 'repairs';

const sourceViews = ['raw', 'effective', 'repairs'] as const;
const viewLabels: Record<ModelSourceView, string> = { raw: '原文', effective: '有效源码', repairs: '修复记录' };
const repairReasons: Readonly<Record<string, string>> = {
  'visual.alias': '转换视觉属性别名',
  'visual.literal': '规范视觉属性值',
  'visual.omit': '省略无效的可选外观属性',
  'visual.duplicate': '移除重复的外观属性',
  'visual.unrecognized': '省略已登记的展示字段',
  'model.replace': '应用模型修复',
};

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

export function ModelSource({ text, visible, running, lines, selected, recovery, version, view, onViewChange, onLocateRepair }: {
  text: string;
  visible: boolean;
  running: boolean;
  lines: readonly LineRange[];
  selected: SourceLocation | null;
  recovery: AnswerRecovery | null;
  version: number;
  view: ModelSourceView;
  onViewChange: (view: ModelSourceView) => void;
  onLocateRepair: (position: SourceLocation) => void;
}) {
  const canCompare = !!recovery?.repairs.length;
  const activeView = canCompare ? view : 'raw';
  const pre = useRef<HTMLPreElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const follow = useRef(true);
  const tabs = useRef<Partial<Record<ModelSourceView, HTMLButtonElement | null>>>({});
  useLayoutEffect(() => {
    const element = pre.current;
    if (visible && element && activeView === 'raw' && !selected && follow.current) element.scrollTop = element.scrollHeight;
  }, [text, selected, activeView, visible]);
  useLayoutEffect(() => {
    if (!visible || !selected || !target.current) return;
    pre.current?.focus({ preventScroll: true });
    target.current.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [selected]);

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    const index = sourceViews.indexOf(activeView);
    let next: ModelSourceView;
    switch (event.key) {
      case 'ArrowLeft': next = sourceViews[(index + sourceViews.length - 1) % sourceViews.length]; break;
      case 'ArrowRight': next = sourceViews[(index + 1) % sourceViews.length]; break;
      case 'Home': next = sourceViews[0]; break;
      case 'End': next = sourceViews[sourceViews.length - 1]; break;
      default: return;
    }
    event.preventDefault();
    onViewChange(next);
    tabs.current[next]?.focus();
  }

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
        <h3 id="model-raw-title">{canCompare ? '模型响应' : '原始模型响应'}</h3>
        {canCompare && <div className="model-source-tabs" role="tablist" aria-label="模型响应视图" onKeyDown={navigateTabs}>
          {sourceViews.map((name) => (
            <button key={name} type="button" role="tab" id={`model-source-tab-${name}`}
              aria-controls={`model-source-panel-${name}`} aria-selected={activeView === name}
              tabIndex={activeView === name ? 0 : -1}
              ref={(tab) => { tabs.current[name] = tab; }} onClick={() => onViewChange(name)}>
              {viewLabels[name]}
            </button>
          ))}
        </div>}
        {activeView === 'raw' && <CopyButton size="sm" variant="ghost" label="复制原文" text={text} disabled={!text} />}
        {activeView === 'effective' && recovery && <CopyButton size="sm" variant="ghost" label="复制有效源码"
          text={recovery.effectiveText} disabled={!recovery.effectiveText} />}
      </div>
      <div id="model-source-panel-raw" role={canCompare ? 'tabpanel' : undefined}
        aria-labelledby={canCompare ? 'model-source-tab-raw' : undefined} hidden={activeView !== 'raw'}>
        {text ? (
          <pre id="model-raw" className="model-raw" ref={pre} data-testid="model-raw" tabIndex={0}
            aria-label="模型输出原文" aria-description={selected ? sourcePosition(selected) : undefined}
            onScroll={({ currentTarget: el }) => {
              follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16;
            }}><code>{source}</code></pre>
        ) : <p className="stream-empty">{running ? '等待模型输出…' : '未收到模型输出文本。'}</p>}
      </div>
      {canCompare && recovery && <>
        <div id="model-source-panel-effective" role="tabpanel" aria-labelledby="model-source-tab-effective"
          hidden={activeView !== 'effective'}>
          <pre className="model-raw" data-testid="model-effective-source" tabIndex={0}><code>{recovery.effectiveText}</code></pre>
        </div>
        <div id="model-source-panel-repairs" role="tabpanel" aria-labelledby="model-source-tab-repairs"
          hidden={activeView !== 'repairs'}>
          <p className="model-repair-summary">V{version} · 已应用 {recovery.repairs.length} 项修复</p>
          <ul className="model-repair-records" data-testid="model-repair-records">
            {recovery.repairs.map(({ method, code, start, end, line, column, replacement }) => {
              const position = { line, column };
              return (
                <li key={`${start}:${end}`} data-testid="model-repair-entry">
                  <div className="model-diagnostic-meta">
                    <span>{method === 'local' ? '本地修复' : '模型修复'}</span>
                    <button type="button" aria-controls="model-raw" onClick={() => onLocateRepair(position)}>
                      定位到{sourcePosition(position)}
                    </button>
                  </div>
                  <p>{Object.hasOwn(repairReasons, code) ? repairReasons[code] : '调整源码'}</p>
                  <dl className="model-repair-values">
                    <div><dt>原值</dt><dd><code>{text.slice(start, end) || '（空）'}</code></dd></div>
                    <div><dt>新值</dt><dd><code>{replacement || '（空）'}</code></dd></div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      </>}
    </section>
  );
}
