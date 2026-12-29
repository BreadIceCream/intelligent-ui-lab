import { CopyButton } from '@iui/components';
import { WrapText } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { sourceLineRanges, sourceLocationAt, sourcePosition, type SourceLocation } from '../stream/source-location';
import type { AnswerRecovery } from '../stream/use-answer-stream';
import './model-source.css';

export type ModelSourceView = 'raw' | 'effective' | 'repairs';

const sourceViews = ['raw', 'effective', 'repairs'] as const;
const viewLabels: Record<ModelSourceView, string> = { raw: '原文', effective: '有效源码', repairs: '修复记录' };
const repairReasons: Readonly<Record<string, string>> = {
  'visual.alias': '转换视觉属性别名',
  'visual.literal': '规范视觉属性值',
  'visual.omit': '省略无效的可选外观属性',
  'visual.duplicate': '移除重复的外观属性',
  'visual.unrecognized': '省略已登记的展示字段',
  'syntax.template-delimiter': '更正模板字符串的结束引号',
  'model.reference': '用已声明的数据补全引用',
  'model.properties': '局部字段修复',
  'model.option': '关联选项名称与原有标识',
  'model.jsx': '局部界面修复',
  'model.js': '局部计算修复',
  'model.replace': '应用模型修复',
};

function SourceText({ text }: { text: string }) {
  const code = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = code.current;
    if (!element) return;
    const node = element.firstChild;
    // 流式追加保留已有文本节点和选区的偏移。
    if (node instanceof Text && text.startsWith(node.data)) node.appendData(text.slice(node.length));
    else element.replaceChildren(element.ownerDocument.createTextNode(text));
  }, [text]);
  return <code ref={code} />;
}

export function ModelSource({ text, visible, running, lines, selected, recovery, version, view, onViewChange, onLocateRepair }: {
  text: string;
  visible: boolean;
  running: boolean;
  lines: Readonly<ReturnType<typeof sourceLineRanges>>;
  selected: SourceLocation | null;
  recovery: AnswerRecovery | null;
  version: number;
  view: ModelSourceView;
  onViewChange: (view: ModelSourceView) => void;
  onLocateRepair: (position: SourceLocation) => void;
}) {
  const canCompare = !!recovery?.repairs.length;
  const activeView = canCompare ? view : 'raw';
  const effective = activeView === 'effective';
  const activeText = effective ? recovery?.effectiveText ?? '' : text;
  const [wrap, setWrap] = useState({ raw: false, effective: true });
  const sourceView = effective ? 'effective' : 'raw';
  const pre = useRef<HTMLPreElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const follow = useRef(true);
  const showedRunning = useRef(false);
  const tabs = useRef<Partial<Record<ModelSourceView, HTMLButtonElement | null>>>({});
  useLayoutEffect(() => {
    const element = pre.current;
    if (!visible || !element || activeView !== 'raw' || selected) return;
    const followEnd = running || showedRunning.current;
    showedRunning.current = running;
    const selection = element.ownerDocument.getSelection();
    if (!follow.current || (selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(element))) return;
    const end = Math.max(0, element.scrollHeight - element.clientHeight);
    // 首次打开终态从开头开始，之后保留当前位置。追随中的最后一批增量仍滚至末尾。
    element.scrollTop = followEnd ? end : Math.min(element.scrollTop, end);
  }, [text, selected, activeView, visible, running, wrap.raw]);
  useLayoutEffect(() => {
    if (selected && target.current) pre.current?.focus({ preventScroll: true });
  }, [selected]);
  // 等窄屏检查器打开后再定位。切换折行时保留按钮焦点，并让原列仍在视口内。
  useEffect(() => {
    if (!visible || activeView !== 'raw' || !selected) return;
    target.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [selected, visible, activeView, wrap.raw]);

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
  const insertionLines = activeView === 'repairs' && recovery?.repairs.some(({ setup }) => setup)
    ? (lines.length ? lines : sourceLineRanges(text)) : [];
  let source = <SourceText text={text} />;
  if (range && selected) {
    const line = text.slice(range.start, range.end);
    // Babel 的列按 UTF-16 计数。标记完整码点，避免把代理对拆开。
    let offset = selected.column === undefined ? 0 : Math.min(selected.column - 1, line.length);
    if (/[\uDC00-\uDFFF]/u.test(line.charAt(offset)) && /[\uD800-\uDBFF]/u.test(line.charAt(offset - 1))) offset--;
    const columnEnd = offset + ((line.codePointAt(offset) ?? 0) > 0xFFFF ? 2 : 1);
    source = <code>{text.slice(0, range.start)}<span
      className="model-raw-highlight" data-line={selected.line} data-column={selected.column}>
      {line.slice(0, offset)}<span className={selected.column !== undefined || !line ? 'model-raw-column' : undefined} ref={target}>
        {line.slice(offset, columnEnd)}
      </span>{line.slice(columnEnd)}
    </span>{text.slice(range.end)}</code>;
  }

  return (
    <section className="model-original" aria-labelledby="model-raw-title">
      <header className="model-source-heading" data-comparing={canCompare}>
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
        {activeView !== 'repairs' && <div className="model-source-actions">
          <button type="button" className="model-wrap-lines" aria-label="长行折行" aria-pressed={wrap[sourceView]}
            aria-controls={effective ? 'model-effective-source' : text ? 'model-raw' : undefined} disabled={!activeText}
            onClick={() => setWrap(current => ({ ...current, [sourceView]: !current[sourceView] }))}>
            <WrapText aria-hidden="true" />折行
          </button>
          <CopyButton key={activeView} size="sm" variant="ghost" label={effective ? '复制有效源码' : '复制原文'}
            text={activeText} disabled={!activeText} />
        </div>}
      </header>
      <div className="model-source-panel" id="model-source-panel-raw" role={canCompare ? 'tabpanel' : undefined}
        aria-labelledby={canCompare ? 'model-source-tab-raw' : undefined} hidden={activeView !== 'raw'}>
        {text ? (
          <pre id="model-raw" className="model-raw" data-wrap={wrap.raw} ref={pre} data-testid="model-raw" tabIndex={0}
            aria-label="模型输出原文" aria-description={selected ? sourcePosition(selected) : undefined}
            onScroll={({ currentTarget: el }) => {
              if (visible && activeView === 'raw') follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16;
            }}>{source}</pre>
        ) : <p className="stream-empty">{running ? '等待模型输出…' : '未收到模型输出文本。'}</p>}
      </div>
      {canCompare && recovery && <>
        <div className="model-source-panel" id="model-source-panel-effective" role="tabpanel" aria-labelledby="model-source-tab-effective"
          hidden={activeView !== 'effective'}>
          <pre id="model-effective-source" className="model-raw" data-wrap={wrap.effective} data-testid="model-effective-source" tabIndex={0}
            aria-label="应用修复后的有效源码"><code>{recovery.effectiveText}</code></pre>
        </div>
        <div className="model-source-panel" id="model-source-panel-repairs" role="tabpanel" aria-labelledby="model-source-tab-repairs"
          hidden={activeView !== 'repairs'}>
          <p className="model-repair-summary">V{version} · 已应用 {recovery.repairs.length} 项修复</p>
          <ul className="model-repair-records" data-testid="model-repair-records">
            {recovery.repairs.map(({ method, code, start, end, line, column, replacement, setup }) => {
              const position = { line, column };
              const insertion = setup && sourceLocationAt(insertionLines, setup.at);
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
                    <div><dt>修复前</dt><dd><code>{text.slice(start, end) || '（空）'}</code></dd></div>
                    <div><dt>修复后</dt><dd><code>{replacement || '（空）'}</code></dd></div>
                    {setup && <div className="model-repair-setup">
                      <dt className="model-diagnostic-meta">
                        <span>附带声明</span>
                        {insertion && <button type="button" aria-controls="model-raw"
                          aria-label={`定位到附带声明插入点，${sourcePosition(insertion)}`}
                          onClick={() => onLocateRepair(insertion)}>插入于{sourcePosition(insertion)}</button>}
                      </dt>
                      <dd><code>{setup.text}</code></dd>
                    </div>}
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
