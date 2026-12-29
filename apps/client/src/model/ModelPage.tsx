import type { ModelRequest, RepairStatus } from '@iui/protocol';
import { Activity, ArrowDown, Braces, PanelRight } from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ExperimentInspector } from '../experiment/ExperimentInspector';
import { ExperimentJournal } from '../experiment/journal';
import { ReplayAnswer, useLocalReplay } from '../experiment/LocalReplay';
import { sourceLineRanges, sourcePosition, type SourceLocation } from '../stream/source-location';
import { ModelComposer, modelRequest, type Submission } from './ModelComposer';
import { StreamPreview } from './StreamPreview';
import { useReadingPosition } from './use-reading-position';
import { useAnswerStream, type AnswerPhase } from '../stream/use-answer-stream';
import { ModelRuntimeFeedback } from './ModelRuntimeFeedback';
import { ModelSource, type ModelSourceView } from './ModelSource';
import '../stream/stream.css';
import './model.css';

const statuses: Record<AnswerPhase, string> = {
  idle: '等待提交',
  running: '正在生成',
  paused: '已暂停',
  complete: '已完成',
  partial: '部分完成',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '生成失败',
};

const repairStatuses: Record<RepairStatus | 'applied', string> = {
  pending: '正在请求模型修复',
  candidate: '正在校验模型修复',
  applied: '模型修复已生效',
  failed: '模型修复失败',
  timeout: '模型修复超时',
  rejected: '模型修复未通过校验',
};

const diagnosticStages: Readonly<Record<string, string>> = {
  input: '输入检查',
  protocol: '输出协议',
  parse: '语法解析',
  compile: '组件编译',
  validate: '程序校验',
};

// Chromium 在模态边界可能把焦点移到 dialog 自身。让两端直接落到可操作项。
function wrapSheetFocus(event: ReactKeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const dialog = event.currentTarget;
  const stops = Array.from(dialog.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex]'))
    .filter(item => item.tabIndex >= 0 && !item.matches(':disabled') && item.getClientRects().length);
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) return;
  const active = dialog.ownerDocument.activeElement;
  if (active === dialog || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

const noSubscription = () => () => {};

const LiveInspector = memo(function LiveInspector({ journal, visible, onLocateDecision }: {
  journal: ExperimentJournal; visible: boolean; onLocateDecision: (position: SourceLocation) => void;
}) {
  // 收起时保留最后一帧供退场动画使用，停止订阅后续增量。
  const record = useSyncExternalStore(visible ? journal.subscribe : noSubscription, journal.getSnapshot, journal.getSnapshot);
  return <ExperimentInspector record={record} onLocateDecision={onLocateDecision} />;
});

export function ModelPage() {
  const [answerSettings, setAnswerSettings] = useState<Submission | null>(null);
  const [sourceView, setSourceView] = useState<ModelSourceView>('raw');
  const [selected, setSelected] = useState<(SourceLocation & { diagnosticIndex?: number }) | null>(null);
  const answer = useAnswerStream<ModelRequest>({
    url: '/api/answer',
    createJournal: ({ mode, protocol }, answerId) => new ExperimentJournal({ answerId, mode, protocol }),
    recoverAppearance: true,
    unavailableMessage: '服务器暂时无法开始生成。请重试。',
    interruptedMessage: '连接在生成完成前中断。',
  });
  const { phase, controller, modelRepairs, entries, error } = answer;
  const replay = useLocalReplay();
  const { active } = replay;
  const { rawText, recovery, version } = active ?? answer;
  const running = phase === 'running';
  const compare = active ? active.record.mode === 'live' : answerSettings?.source === '真实模式';
  const hasRecord = !!(active || answer.journal);
  const [inspectorOpen, setInspecting] = useState(false);
  const inspecting = hasRecord && inspectorOpen;
  const [runSelected, setShowRun] = useState(false);
  const showRun = !compare || runSelected;
  const page = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [narrow, setNarrow] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusAtClose = useRef<Element | null>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const { thread, showJump, jump } = useReadingPosition(answerSettings);
  const overlay = narrow && inspecting;
  const idle = !answerSettings && !active;
  const lastSnapshot = useMemo(() => entries.filter(({ result }) => result === 'committed' || result === 'rejected').at(-1), [entries]);
  const runtimeError = lastSnapshot?.result === 'rejected' ? '最新版本未通过本地运行校验。' : null;
  const finished = phase === 'complete' || phase === 'partial';
  const unresolvedRepair = modelRepairs.some(batch => batch.status === 'rejected' && batch.candidateVersion !== undefined);
  const finalRuntimeError = finished && !unresolvedRepair ? runtimeError : null;
  const displayPhase = finalRuntimeError ? 'failed' : phase;
  const displayError = finalRuntimeError ?? error;
  const diagnostics = useMemo(() => entries.flatMap(({ diagnostic }) => diagnostic ? [diagnostic] : []), [entries]);
  const hasDiagnostics = !active && diagnostics.length > 0;
  const canLocate = hasDiagnostics || selected !== null;
  const lines = useMemo(() => canLocate ? sourceLineRanges(rawText) : [], [rawText, canLocate]);

  useLayoutEffect(() => {
    const root = page.current;
    if (!root || typeof ResizeObserver !== 'function') return;
    // 以界面实际可用的 rem 数判断是否适合并排，兼顾只放大文字的用户。
    const update = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setNarrow(root.clientWidth <= 54 * rem);
    };
    const size = new ResizeObserver(update);
    size.observe(root);
    update();
    return () => size.disconnect();
  }, []);

  function closeInspector() {
    focusAtClose.current = document.activeElement;
    setInspecting(false);
  }

  // 窄屏由原生模态框约束焦点，顶部导航也在模态范围之外。
  useLayoutEffect(() => {
    const dialog = sheet.current;
    if (!dialog || !overlay) return;
    dialog.showModal();
    return () => dialog.close();
  }, [overlay]);

  useLayoutEffect(() => {
    // 在同一次关闭提交中恢复焦点，避免下一帧覆盖用户已经选中的控件。
    const previous = focusAtClose.current;
    focusAtClose.current = null;
    if (!inspecting && previous) {
      const active = document.activeElement;
      if (active === previous || active === document.body || !active) {
        opener.current?.focus({ preventScroll: true });
      }
    }
    if (!inspecting) return;
    if (!selected) (overlay ? closer : opener).current?.focus({ preventScroll: true });
    if (overlay) {
      if (selected) sheet.current?.querySelector<HTMLElement>('#model-raw')?.focus({ preventScroll: true });
      return;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.model-hint-panel:popover-open')) {
        closeInspector();
      }
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [inspecting, selected, overlay]);

  const locate = useCallback((position: SourceLocation & { diagnosticIndex?: number }) => {
    setInspecting(true);
    setShowRun(false);
    setSourceView('raw');
    setSelected(position);
  }, []);

  function send(submission: Submission) {
    if (running || !answer.start(modelRequest(submission))) return false;
    replay.close();
    setAnswerSettings(submission);
    resetLocation();
    return true;
  }

  function resetLocation() {
    setSourceView('raw');
    setSelected(null);
  }

  const toolbar = hasRecord && document.getElementById('runtime-toolbar-actions');
  const toggle = hasRecord && (
    <button type="button" className="toolbar-button inspector-toggle model-inspect" ref={opener}
      aria-label={inspecting && !narrow ? (compare ? '关闭模型响应' : '关闭运行记录') : (compare ? '打开模型响应' : '打开运行记录')}
      aria-expanded={inspecting} aria-controls="model-inspector"
      title={inspecting ? '收起检查器' : compare ? '查看模型响应与运行记录' : '查看运行记录'}
      onClick={() => {
        setSelected(null);
        if (inspecting) closeInspector();
        else setInspecting(true);
      }}>
      <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
      {!!recovery?.repairs.length && <span className="model-fix-count">{recovery.repairs.length}</span>}
    </button>
  );

  const inspector = hasRecord && (
    <>
      <div className="model-inspector-bar">
        {compare ? (
          <div className="model-inspector-switch" role="group" aria-label="检查内容">
            <button type="button" aria-pressed={!showRun} onClick={() => setShowRun(false)}>
              <Braces size={16} aria-hidden="true" />源码
            </button>
            <button type="button" aria-pressed={showRun} onClick={() => setShowRun(true)}>
              <Activity size={16} aria-hidden="true" />运行记录
            </button>
          </div>
        ) : <strong><Activity size={17} aria-hidden="true" />离线模拟</strong>}
        {version > 0 && <span className="stream-version" title="程序版本">V{version}</span>}
      </div>
      {showRun ? (active
        ? <ExperimentInspector key={active.id} record={active.record} readOnly onLocateDecision={locate} />
        : answer.journal && <LiveInspector journal={answer.journal} visible={inspecting} onLocateDecision={locate} />
      ) : (
        <ModelSource key={active ? 'replay-' + active.id : controller?.answerId} text={rawText} visible={inspecting} running={running}
          lines={lines} selected={selected} recovery={recovery} version={version}
          view={sourceView} onViewChange={setSourceView} onLocateRepair={locate} />
      )}
    </>
  );

  return (
    <main ref={page} className="model-page" data-idle={idle} data-inspecting={inspecting}>
      {toolbar ? createPortal(toggle, toolbar) : toggle}
      <div className="model-chat" inert={overlay}>
        <section className="model-answer" hidden={!!active} aria-labelledby="model-answer-heading">
          <header className="model-chat-bar">
            <div className="model-answer-heading">
              <h2 id="model-answer-heading" className="model-sr">回答</h2>
              <span className="model-answer-label" data-testid="model-source">{answerSettings?.source ?? '离线模拟'}</span>
              {answerSettings?.source === '离线模拟' && <span className="model-answer-label">{answerSettings.scenario}</span>}
              {answerSettings?.source === '真实模式' && answerSettings.model && (
                <span className="model-answer-label model-answer-model" data-testid="model-name" title={answerSettings.model}>{answerSettings.model}</span>
              )}
              {answerSettings?.source === '真实模式' && answerSettings.caseTitle && <span className="model-answer-label">{answerSettings.caseTitle}</span>}
              {answerSettings && <span className="model-answer-label model-protocol" data-testid="model-protocol">{answerSettings.protocol}</span>}
            </div>
            <p className="stream-status" data-testid="model-status" data-phase={displayPhase} role="status">{statuses[displayPhase]}</p>
          </header>
          <div className="model-scroll" ref={thread}>
            <div className="model-messages" role="list" aria-label="本次对话">
              {answerSettings && (
                <div role="listitem" className="model-user" aria-label="用户消息">
                  <div className="model-bubble" data-testid="model-user-message">{answerSettings.question}</div>
                </div>
              )}
              <div role="listitem" className="model-reply" aria-label="模型回答">
                <div className="model-preview" data-testid="model-preview">
                  {controller && <StreamPreview key={controller.answerId} controller={controller}
                    running={running} preview={answer.markdownPreview} error={displayError} />}
                </div>
                {controller && <ModelRuntimeFeedback controller={controller} />}
                {modelRepairs.length > 0 && (
                  <div role="status" aria-label="模型修复进度" aria-atomic="false">
                    <ol className="model-repair-batches">
                      {modelRepairs.map(({ status, count, elapsedMs, inputTokens, outputTokens }, index) => (
                        <li key={index} className="model-repair-progress" data-testid="model-repair-status"
                          data-batch={index + 1} data-status={status}>
                          <span>第 {index + 1} 批</span>
                          <strong>{repairStatuses[status]}</strong>
                          <span>{count} 个目标</span>
                          {status !== 'pending' && elapsedMs !== undefined && <span>耗时 {elapsedMs} ms</span>}
                          {inputTokens !== undefined && <span>输入 {inputTokens} token</span>}
                          {outputTokens !== undefined && <span>输出 {outputTokens} token</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                {displayError && (
                  <p className="stream-error" data-testid="model-error" data-partial={displayPhase === 'partial'}
                    role={displayPhase === 'partial' ? undefined : 'alert'}>{displayError}</p>
                )}
                {hasDiagnostics ? (
                  <section className="model-diagnostics" data-testid="model-diagnostic" aria-labelledby="model-diagnostic-heading">
                    <h3 id="model-diagnostic-heading">生成诊断</h3>
                    <ul>
                      {diagnostics.map(({ stage, line, column, message, recoverable }, index) => {
                        const position = sourcePosition({ line, column });
                        return (
                          <li key={index} data-testid="model-diagnostic-entry" data-recoverable={recoverable === true}>
                            <div className="model-diagnostic-meta">
                              <span>{Object.hasOwn(diagnosticStages, stage) ? diagnosticStages[stage] : '生成检查'}</span>
                              {recoverable && <span className="model-diagnostic-skipped">已跳过</span>}
                              {compare && lines[line - 1] ? (
                                <button type="button" aria-controls="model-raw" aria-current={selected?.diagnosticIndex === index ? 'location' : undefined}
                                  onClick={() => locate({ diagnosticIndex: index, line, column })}>定位到{position}</button>
                              ) : <span>{position}</span>}
                            </div>
                            <p>{message}</p>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ) : !finished && runtimeError && <p className="stream-error" data-testid="model-diagnostic">{runtimeError}</p>}
              </div>
            </div>
          </div>
          {showJump && <button className="model-jump" type="button" aria-label="滚动到最新回答" onClick={jump}>
            <ArrowDown size={18} aria-hidden="true" />
          </button>}
        </section>

        {active && <ReplayAnswer key={active.id} replay={active} close={() => {
          replay.close();
          resetLocation();
        }} />}
        {replay.status && (
          <div className="replay-notice replay-import-status" data-warning={replay.status !== 'loading'}>
            {replay.status === 'loading' ? <span role="status">正在离线回放…</span> :
              <span role="alert" data-testid="replay-error">{replay.status.error}</span>}
            <button type="button" className="model-close replay-exit" onClick={replay.dismiss}>
              {replay.status === 'loading' ? '取消导入' : '关闭提示'}
            </button>
          </div>
        )}
        <ModelComposer idle={idle} submitted={active ? undefined : answerSettings?.question} running={running} onSend={send}
          onCancel={answer.cancel} onImport={file => void replay.load(file, resetLocation)} />
      </div>

      {inspector && (narrow ? (
        <dialog id="model-inspector" className="model-sheet" ref={sheet} aria-label="回答检查器" aria-modal="true"
          onKeyDown={wrapSheetFocus}
          onCancel={event => { event.preventDefault(); closeInspector(); }}
          onClick={event => {
            if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) {
              closeInspector();
            }
          }}>
          <button type="button" className="toolbar-button inspector-toggle" ref={closer} onClick={closeInspector}
            aria-label={compare ? '关闭模型响应' : '关闭运行记录'} title="收起检查器 (Esc)" aria-expanded="true">
            <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <div className="model-inspector" data-open={inspecting}>{inspector}</div>
        </dialog>
      ) : (
        <aside id="model-inspector" className="model-inspector" data-open={inspecting} aria-hidden={!inspecting} inert={!inspecting} aria-label="回答检查器">
          {inspector}
        </aside>
      ))}
    </main>
  );
}
