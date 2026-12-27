import { Select } from '@iui/components';
import type { ModelProtocol, ModelRequest, RepairStatus } from '@iui/protocol';
import { ArrowDown, ArrowUp, FileUp, Info, ListChecks, PanelRight, Square, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ExperimentInspector } from '../experiment/ExperimentInspector';
import { ExperimentJournal } from '../experiment/journal';
import { ReplayDialog } from '../experiment/ReplayDialog';
import labCases from '../../../../fixtures/model-lab-cases.json';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { useAnswerStream, type AnswerPhase } from '../stream/use-answer-stream';
import { ModelRuntimeFeedback } from './ModelRuntimeFeedback';
import { ModelSource, sourceLineRanges, sourcePosition, type ModelSourceView, type SourceLocation } from './ModelSource';
import '../stream/stream.css';
import './model.css';

const sources = { 离线模拟: 'mock', 真实模式: 'live' } satisfies Record<string, ModelRequest['mode']>;
const sourceOptions = Object.keys(sources);
const scenarios = {
  温度换算: 'temperature',
  野餐采购: 'cart',
  纯文字: 'prose',
  拒答: 'refusal',
  中途断流: 'interrupt',
  局部错误: 'invalid',
} satisfies Record<string, Extract<ModelRequest, { mode: 'mock' }>['scenario']>;
const scenarioOptions = Object.keys(scenarios);
const protocols = {
  'C · Custom Tools + CFG': 'cfg',
  'A · 现有 Markdown': 'legacy',
  'B · Structured Outputs': 'json',
} satisfies Record<string, ModelProtocol>;
const protocolOptions = Object.keys(protocols);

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

const questionMaxLength = 500;

const customQuestion = '自定义问题';
const caseOptions = [customQuestion, ...labCases.map(item => item.title)];
const evaluationPrompt = labCases.find(item => item.id === 'LAB')!.question;

function useReadingPosition(answer: object | null, version: number) {
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showJump, setShowJump] = useState(false);

  function jump() {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setShowJump(false);
  }

  useLayoutEffect(() => {
    if (answer) jump();
  }, [answer]);

  useLayoutEffect(() => {
    const el = thread.current;
    if (!el || !answer) return;
    if (following.current && !el.contains(document.activeElement)) jump();
    else setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 64);
  }, [answer, version]);

  function track() {
    const el = thread.current!;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    following.current = distance < 32;
    setShowJump(distance > 64);
  }

  return { thread, showJump, jump, track };
}

const LiveInspector = memo(function LiveInspector({ journal }: { journal: ExperimentJournal }) {
  const record = useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot);
  return <ExperimentInspector record={record} />;
});

export function ModelPage() {
  const [source, setSource] = useState<keyof typeof sources>('离线模拟');
  const [protocol, setProtocol] = useState<keyof typeof protocols>('C · Custom Tools + CFG');
  const [answerSettings, setAnswerSettings] = useState<{
    source: keyof typeof sources;
    protocol: keyof typeof protocols;
    caseTitle?: string;
    question: string;
  } | null>(null);
  const [scenario, setScenario] = useState<keyof typeof scenarios>('温度换算');
  const [selectedCase, setSelectedCase] = useState<(typeof labCases)[number]>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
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
  const mode = sources[source];
  const mock = mode === 'mock';
  const compare = answerSettings?.source === '真实模式';
  const [inspecting, setInspecting] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const [replayFile, setReplayFile] = useState<File | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const [narrow, setNarrow] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const { thread, showJump, jump, track } = useReadingPosition(answerSettings, version);
  const activeCase = mock ? undefined : selectedCase;
  const draftKey = activeCase?.id ?? mode;
  const question = drafts[draftKey] ?? activeCase?.question ?? '';
  const edited = activeCase && question !== activeCase.question;
  const questionField = useRef<HTMLTextAreaElement>(null);
  const canComplete = !mock && !activeCase && !running && question === '';
  const lastSnapshot = useMemo(() => entries.filter(({ result }) => result === 'committed' || result === 'rejected').at(-1), [entries]);
  const runtimeError = lastSnapshot?.result === 'rejected' ? '最新版本未通过本地运行校验。' : null;
  const finished = phase === 'complete' || phase === 'partial';
  const displayPhase = finished && runtimeError ? 'failed' : phase;
  const displayError = (finished ? runtimeError : null) ?? error;
  const diagnostics = useMemo(() => entries.flatMap(({ diagnostic }) => diagnostic ? [diagnostic] : []), [entries]);
  const hasDiagnostics = diagnostics.length > 0;
  const canLocate = hasDiagnostics || selected !== null;
  const lines = useMemo(() => canLocate ? sourceLineRanges(answer.rawText) : [], [answer.rawText, canLocate]);

  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 54rem)');
    if (!query) return;
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  function closeInspector() {
    setInspecting(false);
    const focus = () => opener.current?.focus({ preventScroll: true });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    else setTimeout(focus, 0);
  }

  useLayoutEffect(() => {
    if (!inspecting || replayFile) return;
    if (!selected) closer.current?.focus({ preventScroll: true });
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.model-hint-panel:popover-open')) {
        closeInspector();
      }
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [inspecting, selected, replayFile]);

  function locate(position: SourceLocation & { diagnosticIndex?: number }) {
    setInspecting(true);
    setShowRun(false);
    setSourceView('raw');
    setSelected(position);
  }

  function fillExample() {
    if (running || mock) return;
    setDrafts(previous => ({ ...previous, [draftKey]: activeCase?.question ?? evaluationPrompt }));
    setFormError(null);
    questionField.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running) return;
    const input = question.trim();
    if (input.length === 0 || input.length > questionMaxLength) {
      setFormError(`请输入 1–${questionMaxLength} 个字符的问题。`);
      return;
    }

    const request = mock
      ? { mode: 'mock', scenario: scenarios[scenario], question: input } as const
      : { mode: 'live', question: input } as const;
    if (answer.start({ ...request, protocol: protocols[protocol] })) {
      setFormError(null);
      setAnswerSettings({ source, protocol, caseTitle: activeCase?.title, question: input });
      setInspecting(false);
      setShowRun(mock);
      questionField.current?.blur();
      setSourceView('raw');
      setSelected(null);
    }
  }

  const idle = !answerSettings;
  const overlay = narrow && inspecting;

  return (
    <main className="model-page" data-idle={idle} data-inspecting={inspecting}>
      <div className="model-chat" inert={overlay}>
        <section className="model-answer" aria-labelledby="model-answer-heading">
          <header className="model-chat-bar">
            <div className="model-answer-heading">
              <h2 id="model-answer-heading" className="model-sr">回答</h2>
              <span className="model-answer-label" data-testid="model-source">{answerSettings?.source ?? source}</span>
              {answerSettings?.caseTitle && <span className="model-answer-label">{answerSettings.caseTitle}</span>}
              {answerSettings && <span className="model-answer-label model-protocol" data-testid="model-protocol">{answerSettings.protocol}</span>}
            </div>
            <p className="stream-status" data-testid="model-status" data-phase={displayPhase} role="status">{statuses[displayPhase]}</p>
            {answer.journal && <button type="button" className="model-inspect" ref={opener}
              aria-label={compare ? '打开模型响应' : '打开运行记录'} aria-expanded={inspecting} aria-controls="model-inspector"
              onClick={() => { setSelected(null); setInspecting(!inspecting); }}>
              <PanelRight size={17} aria-hidden="true" />
              <span>{compare ? '模型响应' : '运行记录'}</span>
              {!!recovery?.repairs.length && <span className="model-fix-count">{recovery.repairs.length}</span>}
            </button>}
          </header>
          <div className="model-scroll" ref={thread} onScroll={track}>
            <div className="model-messages" role="list" aria-label="本次对话">
              {answerSettings && (
                <div role="listitem" className="model-user" aria-label="用户消息">
                  <div className="model-bubble" data-testid="model-user-message">{answerSettings.question}</div>
                </div>
              )}
              <div role="listitem" className="model-reply" aria-label="模型回答">
                <div className="model-preview" data-testid="model-preview">
                  {controller && <RuntimeTree key={controller.answerId} controller={controller} />}
                  {!idle && version === 0 && !displayError && (
                    <p className="stream-empty">{running ? '正在生成…' : '尚未收到可显示的内容。'}</p>
                  )}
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

        <div className="model-dock">
          {idle && <h1 className="model-welcome">模型实验</h1>}
          <form className="model-form" aria-label="提交问题" onSubmit={submit}>
            <div className="model-composer" data-compact={!idle}>
              <label className="model-sr" htmlFor="model-question">问题</label>
              <textarea
                id="model-question"
                data-mode={mode}
                ref={questionField}
                aria-describedby={`model-question-length${canComplete ? ' model-example' : ''}${formError ? ' model-question-error' : ''}`}
                aria-invalid={formError ? true : undefined}
                rows={1}
                data-submitted={answerSettings?.question === question.trim()}
                readOnly={running}
                value={question}
                placeholder={mock ? '例如，用滑块把摄氏温度换算成华氏温度。' : activeCase ? '输入问题，或恢复用例原文。' : evaluationPrompt}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                    event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (!running && !event.repeat) event.currentTarget.form?.requestSubmit();
                  } else if (event.key === 'Tab' && canComplete) {
                    event.preventDefault();
                    fillExample();
                  }
                }}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDrafts((previous) => ({ ...previous, [draftKey]: value }));
                  if (formError) setFormError(null);
                }}
              />
              <div className="model-tools">
                {/* 用不同节点，避免取消点击的默认动作落到切换后的提交按钮。 */}
                {running ? (
                  <button key="cancel" type="button" className="model-round model-stop" aria-label="取消" title="停止生成" onClick={answer.cancel}>
                    <Square size={14} fill="currentColor" aria-hidden="true" />
                  </button>
                ) : (
                  <button key="send" type="submit" className="model-round model-send" aria-label="提交问题" title="发送问题 (Enter)">
                    <ArrowUp size={20} aria-hidden="true" />
                  </button>
                )}
                <div className="model-settings" data-protocol={protocols[protocol]}>
                  <Select label="回答来源" value={source} options={sourceOptions} size="sm" disabled={running}
                    onChange={(value) => {
                      setSource(value as keyof typeof sources);
                      setFormError(null);
                    }} />
                  {mock ? (
                    <Select label="模拟场景" value={scenario} options={scenarioOptions} size="sm" disabled={running}
                      onChange={(value) => setScenario(value as keyof typeof scenarios)} />
                  ) : (
                    <Select label="测试用例" value={activeCase?.title ?? customQuestion} options={caseOptions} size="sm" disabled={running}
                      onChange={value => {
                        setSelectedCase(labCases.find(item => item.title === value));
                        if (questionField.current) questionField.current.scrollTop = 0;
                        setFormError(null);
                      }} />
                  )}
                  <Select label="输出协议" value={protocol} options={protocolOptions} size="sm" disabled={running}
                    onChange={(value) => setProtocol(value as keyof typeof protocols)} />
                </div>
                <button type="button" className="model-import model-close" disabled={running}
                  title="导入本地回放" aria-label="导入本地回放" onClick={() => filePicker.current?.click()}>
                  <FileUp size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            {formError && <p id="model-question-error" className="stream-error" role="alert">{formError}</p>}
            <div className="model-hints">
              {canComplete && (
                <button type="button" id="model-example" className="model-example" onClick={fillExample}>
                  <kbd>Tab</kbd> 填入示例
                </button>
              )}
              {edited && !running && (
                <button type="button" className="model-example" onClick={fillExample}>恢复原文</button>
              )}
              <span id="model-question-length">{activeCase ? `${question.length} / ${questionMaxLength}` : `1–${questionMaxLength} 个字符`}</span>
              {activeCase && (
                <div className="model-hint model-checkpoints" key={activeCase.id}>
                  <button type="button" popoverTarget="model-expected">
                    <ListChecks size={16} aria-hidden="true" />验收要点
                  </button>
                  <div id="model-expected" className="model-hint-panel" popover="auto">
                    <strong>{activeCase.title}</strong>
                    <p>{activeCase.expected}</p>
                  </div>
                </div>
              )}
              {mock ? <p className="model-source-note">离线模拟由所选场景决定输出。</p> : (
                <div className="model-hint model-source-note">
                  <button type="button" popoverTarget="model-cost">
                    <Info size={15} aria-hidden="true" />可能产生费用
                  </button>
                  <div id="model-cost" className="model-hint-panel" popover="auto">
                    <strong>真实模式费用说明</strong>
                    <p>提交会将问题发送至模型。启用模型修复后可能产生额外费用，修复请求次数上限由服务端配置决定。</p>
                  </div>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>

      <input ref={filePicker} type="file" accept=".json,application/json" hidden
        aria-label="导入本地回放" disabled={running} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file && !running) setReplayFile(file);
        }} />
      {replayFile && <ReplayDialog file={replayFile} close={() => setReplayFile(null)} />}
      {answer.journal && (
        <aside id="model-inspector" className="model-inspector" hidden={!inspecting}
          role={overlay ? 'dialog' : 'complementary'} aria-modal={overlay || undefined} aria-label="回答检查器">
          <div className="model-inspector-bar">
            {compare ? (
              <div className="model-inspector-switch" role="group" aria-label="检查内容">
                <button type="button" aria-pressed={!showRun} onClick={() => setShowRun(false)}>源码</button>
                <button type="button" aria-pressed={showRun} onClick={() => setShowRun(true)}>运行记录</button>
              </div>
            ) : <strong>离线模拟</strong>}
            {version > 0 && <span className="stream-version">V{version}</span>}
            <button type="button" className="model-close" ref={closer} onClick={closeInspector}
              aria-label={compare ? '关闭模型响应' : '关闭运行记录'}>
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          {showRun ? (inspecting && <LiveInspector journal={answer.journal} />) : (
            <ModelSource key={controller?.answerId} text={answer.rawText} visible={inspecting} running={running}
              lines={lines} selected={selected} recovery={recovery} version={version}
              view={sourceView} onViewChange={setSourceView} onLocateRepair={locate} />
          )}
        </aside>
      )}
    </main>
  );
}
