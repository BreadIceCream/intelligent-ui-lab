import { Select } from '@iui/components';
import type { ModelProtocol, ModelRequest, RepairStatus } from '@iui/protocol';
import { ArrowUp, Square } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { useAnswerStream, type AnswerPhase } from '../stream/use-answer-stream';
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

const evaluationPrompt = [
  '请做一个可交互的中文实验评估台，标题是 Agent Evaluation Lab。顶部左侧是蓝底白色烧瓶，右侧显示绿色就绪状态。整体留白充足，分区用细线隔开。',
  '概览分两列，用大号数字突出解决率、预计成功数、成本和耗时。下方能修改实验名、选择智能体和基准集，调整任务数、并发数和预算。默认 100 项任务、4 路并发、预算 30 美元。',
  '记忆、重排、验证可分别开关，默认开启前两项。基础解决率为 64%，每项任务花费 12 美分。开启记忆、重排、验证后，解决率分别提高 8、5、3 个百分点，每项任务分别多花 3、1.8、2 美分。极速、均衡、质量三种策略的单项耗时分别为 2、3、5 分钟，默认均衡。调整后立即更新概览、剩余预算或超支金额，按并发数折算总耗时。',
  '分析区可切换查看各方案的解决率对比、各项费用占比和任务如何分流再汇合。下方并排对照基线、当前值和变化量。',
  '准备清单有四项，勾选后划去文字，并同步显示完成数和进度。底部能选择日期、填写备注、一键复制最新配置和结果，也能恢复默认设置。',
].join('\n');

export function ModelPage() {
  const [source, setSource] = useState<keyof typeof sources>('离线模拟');
  const [protocol, setProtocol] = useState<keyof typeof protocols>('C · Custom Tools + CFG');
  const [answerSettings, setAnswerSettings] = useState<{
    source: keyof typeof sources;
    protocol: keyof typeof protocols;
  } | null>(null);
  const [scenario, setScenario] = useState<keyof typeof scenarios>('温度换算');
  const [drafts, setDrafts] = useState({ mock: '', live: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [sourceView, setSourceView] = useState<ModelSourceView>('raw');
  const [selected, setSelected] = useState<(SourceLocation & { diagnosticIndex?: number }) | null>(null);
  const answer = useAnswerStream<ModelRequest>({
    url: '/api/answer',
    unavailableMessage: '服务器暂时无法开始生成。请重试。',
    interruptedMessage: '连接在生成完成前中断。',
  });
  const { phase, controller, version, recovery, modelRepairs, entries, error } = answer;
  const running = phase === 'running';
  const mode = sources[source];
  const mock = mode === 'mock';
  const compare = answerSettings?.source === '真实模式';
  const question = drafts[mode];
  const questionField = useRef<HTMLTextAreaElement>(null);
  const canComplete = !mock && !running && question === '';
  const lastSnapshot = entries.filter(({ result }) => result === 'committed' || result === 'rejected').at(-1);
  const runtimeError = lastSnapshot?.result === 'rejected' ? '最新版本未通过本地运行校验。' : null;
  const finished = phase === 'complete' || phase === 'partial';
  const displayPhase = finished && runtimeError ? 'failed' : phase;
  const displayError = (finished ? runtimeError : null) ?? error;
  const diagnostics = useMemo(() => entries.flatMap(({ diagnostic }) => diagnostic ? [diagnostic] : []), [entries]);
  const hasDiagnostics = diagnostics.length > 0;
  const canLocate = hasDiagnostics || !!recovery?.repairs.length;
  const lines = useMemo(() => canLocate ? sourceLineRanges(answer.rawText) : [], [answer.rawText, canLocate]);

  function locate(position: SourceLocation & { diagnosticIndex?: number }) {
    setSourceView('raw');
    setSelected(position);
  }

  function fillExample() {
    if (!canComplete) return;
    setDrafts(previous => ({ ...previous, live: evaluationPrompt }));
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
      setAnswerSettings({ source, protocol });
      setSourceView('raw');
      setSelected(null);
    }
  }

  return (
    <main className="stream-page model-page" data-compare={compare}>
      <header className="stream-intro">
        <h1>模型实验</h1>
        <p>提交问题，查看流式回答中的文字和可交互控件。</p>
      </header>

      <form className="model-form" aria-label="提交问题" onSubmit={submit}>
        <div className="stream-settings model-settings">
          <Select label="回答来源" value={source} options={sourceOptions} size="sm" disabled={running}
            onChange={(value) => {
              setSource(value as keyof typeof sources);
              setFormError(null);
            }} />
          {mock && (
            <Select label="模拟场景" value={scenario} options={scenarioOptions} size="sm" disabled={running}
              onChange={(value) => setScenario(value as keyof typeof scenarios)} />
          )}
          <Select label="输出协议" value={protocol} options={protocolOptions} size="sm" disabled={running}
            onChange={(value) => setProtocol(value as keyof typeof protocols)} />
        </div>
        <p className="model-source-note">
          {mock
            ? '离线模拟由所选场景决定输出。问题会传给本地 SDK 作为输入。'
            : '真实模式需由服务端启用并配置模型和凭据。提交会发送问题，可能产生费用。启用模型修复后可能产生额外费用，修复请求次数上限由服务端配置决定。'}
        </p>
        <div className="model-composer">
          <div className="model-question-label">
            <label htmlFor="model-question">问题</label>
            {canComplete && (
              <button type="button" id="model-example" className="model-example" onClick={fillExample}>
                <kbd>Tab</kbd> 填入示例
              </button>
            )}
            <span id="model-question-length">1–{questionMaxLength} 个字符</span>
          </div>
          <textarea
            id="model-question"
            data-mode={mode}
            ref={questionField}
            aria-describedby={`model-question-length${canComplete ? ' model-example' : ''}${formError ? ' model-question-error' : ''}`}
            aria-invalid={formError ? true : undefined}
            rows={mock ? 3 : 8}
            readOnly={running}
            value={question}
            placeholder={mock ? '例如，用滑块把摄氏温度换算成华氏温度。' : evaluationPrompt}
            onKeyDown={(event) => {
              if (!canComplete || event.key !== 'Tab' || event.shiftKey || event.ctrlKey ||
                event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              fillExample();
            }}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDrafts((previous) => ({ ...previous, [mode]: value }));
              if (formError) setFormError(null);
            }}
          />
          {formError && <p id="model-question-error" className="stream-error" role="alert">{formError}</p>}
          <div className="stream-actions model-actions">
            {running && (
              <button type="button" className="stream-button" onClick={answer.cancel}>
                <Square size={14} aria-hidden="true" />取消
              </button>
            )}
            <button type="submit" className="stream-button stream-button--primary" aria-disabled={running || undefined}>
              <ArrowUp size={16} aria-hidden="true" />提交问题
            </button>
          </div>
        </div>
      </form>

      <section className="model-answer" aria-labelledby="model-answer-heading">
        <div className="stream-section-head">
          <div className="model-answer-heading">
            <h2 id="model-answer-heading">回答</h2>
            <span className="model-answer-label" data-testid="model-source">{answerSettings?.source ?? source}</span>
            {answerSettings && (
              <span className="model-answer-label" data-testid="model-protocol">{answerSettings.protocol}</span>
            )}
          </div>
          <p className="stream-status" data-testid="model-status" data-phase={displayPhase} role="status">{statuses[displayPhase]}</p>
        </div>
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
        <div className="model-panes">
          {compare && <ModelSource key={controller?.answerId} text={answer.rawText} running={running}
            lines={lines} selected={selected} recovery={recovery} version={version}
            view={sourceView} onViewChange={setSourceView} onLocateRepair={locate} />}
          <div className="model-rendered">
            {compare && (
              <div className="model-pane-heading">
                <h3>渲染结果</h3>
                {version > 0 && <span className="stream-version">V{version}</span>}
              </div>
            )}
            <div className="stream-preview" data-testid="model-preview">
              {controller && <RuntimeTree key={controller.answerId} controller={controller} />}
              {version === 0 && (!displayError || compare) && (
                <p className="stream-empty">{phase === 'idle' ? '提交问题后，回答会显示在这里。' : '尚未收到可显示的内容。'}</p>
              )}
            </div>
          </div>
        </div>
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
      </section>
    </main>
  );
}
