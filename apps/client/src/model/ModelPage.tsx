import type { ModelRequest, RepairStatus } from '@iui/protocol';
import { Activity, ArrowDown, Braces, PanelRight, X } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ExperimentInspector } from '../experiment/ExperimentInspector';
import { ExperimentJournal } from '../experiment/journal';
import { ReplayDialog } from '../experiment/ReplayDialog';
import { ModelComposer, modelRequest, type Submission } from './ModelComposer';
import { StreamPreview } from './StreamPreview';
import { useReadingPosition } from './use-reading-position';
import { useAnswerStream, type AnswerPhase } from '../stream/use-answer-stream';
import { ModelRuntimeFeedback } from './ModelRuntimeFeedback';
import { ModelSource, sourceLineRanges, sourcePosition, type ModelSourceView, type SourceLocation } from './ModelSource';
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

const LiveInspector = memo(function LiveInspector({ journal }: { journal: ExperimentJournal }) {
  const record = useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot);
  return <ExperimentInspector record={record} />;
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
  const { phase, controller, version, recovery, modelRepairs, entries, error } = answer;
  const running = phase === 'running';
  const compare = answerSettings?.source === '真实模式';
  const [inspecting, setInspecting] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const [replayFile, setReplayFile] = useState<File | null>(null);
  const page = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [narrow, setNarrow] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusAtClose = useRef<Element | null>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const { thread, showJump, jump } = useReadingPosition(answerSettings);
  const overlay = narrow && inspecting;
  const idle = !answerSettings;
  const lastSnapshot = useMemo(() => entries.filter(({ result }) => result === 'committed' || result === 'rejected').at(-1), [entries]);
  const runtimeError = lastSnapshot?.result === 'rejected' ? '最新版本未通过本地运行校验。' : null;
  const finished = phase === 'complete' || phase === 'partial';
  const displayPhase = finished && runtimeError ? 'failed' : phase;
  const displayError = (finished ? runtimeError : null) ?? error;
  const diagnostics = useMemo(() => entries.flatMap(({ diagnostic }) => diagnostic ? [diagnostic] : []), [entries]);
  const hasDiagnostics = diagnostics.length > 0;
  const canLocate = hasDiagnostics || selected !== null;
  const lines = useMemo(() => canLocate ? sourceLineRanges(answer.rawText) : [], [answer.rawText, canLocate]);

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
    if (!inspecting && previous && !replayFile) {
      const active = document.activeElement;
      if (active === previous || active === document.body || !active) {
        opener.current?.focus({ preventScroll: true });
      }
    }
    if (!inspecting || replayFile) return;
    if (!selected) closer.current?.focus({ preventScroll: true });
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
  }, [inspecting, selected, replayFile, overlay]);

  function locate(position: SourceLocation & { diagnosticIndex?: number }) {
    setInspecting(true);
    setShowRun(false);
    setSourceView('raw');
    setSelected(position);
  }

  function send(submission: Submission) {
    if (running || !answer.start(modelRequest(submission))) return false;
    setAnswerSettings(submission);
    setInspecting(false);
    setShowRun(submission.source === '离线模拟');
    setSourceView('raw');
    setSelected(null);
    return true;
  }

  const inspector = answer.journal && (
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
        <button type="button" className="model-close" ref={closer} onClick={closeInspector}
          aria-label={compare ? '关闭模型响应' : '关闭运行记录'} title="关闭检查器 (Esc)">
          <X size={19} aria-hidden="true" />
        </button>
      </div>
      {showRun ? (inspecting && <LiveInspector journal={answer.journal} />) : (
        <ModelSource key={controller?.answerId} text={answer.rawText} visible={inspecting} running={running}
          lines={lines} selected={selected} recovery={recovery} version={version}
          view={sourceView} onViewChange={setSourceView} onLocateRepair={locate} />
      )}
    </>
  );

  return (
    <main ref={page} className="model-page" data-idle={idle} data-inspecting={inspecting}>
      <div className="model-chat" inert={overlay}>
        <section className="model-answer" aria-labelledby="model-answer-heading">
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
            {answer.journal && <button type="button" className="model-inspect" ref={opener}
              aria-label={compare ? '打开模型响应' : '打开运行记录'} aria-expanded={inspecting} aria-controls="model-inspector"
              title={inspecting ? '收起检查器' : compare ? '查看模型响应与运行记录' : '查看运行记录'}
              onClick={() => { setSelected(null); setInspecting(!inspecting); }}>
              <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{compare ? '模型响应' : '运行记录'}</span>
              {!!recovery?.repairs.length && <span className="model-fix-count">{recovery.repairs.length}</span>}
            </button>}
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

        <ModelComposer submitted={answerSettings?.question} running={running} onSend={send}
          onCancel={answer.cancel} onImport={setReplayFile} />
      </div>

      {replayFile && <ReplayDialog file={replayFile} close={() => setReplayFile(null)} />}
      {inspector && (narrow ? (
        <dialog id="model-inspector" className="model-inspector" ref={sheet} aria-label="回答检查器" aria-modal="true"
          onKeyDown={wrapSheetFocus}
          onCancel={event => { event.preventDefault(); closeInspector(); }}
          onClick={event => {
            if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) {
              closeInspector();
            }
          }}>
          {inspector}
        </dialog>
      ) : (
        <aside id="model-inspector" className="model-inspector" hidden={!inspecting} aria-label="回答检查器">
          {inspector}
        </aside>
      ))}
    </main>
  );
}
