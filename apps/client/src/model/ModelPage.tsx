import { Select } from '@iui/components';
import type { ModelRequest } from '@iui/protocol';
import { ArrowUp, Square } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { useAnswerStream, type AnswerPhase } from '../stream/use-answer-stream';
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
  语法错误: 'invalid',
} satisfies Record<string, Extract<ModelRequest, { mode: 'mock' }>['scenario']>;
const scenarioOptions = Object.keys(scenarios);

const statuses: Record<AnswerPhase, string> = {
  idle: '等待提交',
  running: '正在生成',
  paused: '已暂停',
  complete: '已完成',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '生成失败',
};

const questionMaxLength = 500;

export function ModelPage() {
  const [source, setSource] = useState<keyof typeof sources>('离线模拟');
  const [answerSource, setAnswerSource] = useState<keyof typeof sources | null>(null);
  const [scenario, setScenario] = useState<keyof typeof scenarios>('温度换算');
  const [drafts, setDrafts] = useState({ mock: '', live: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const answer = useAnswerStream<ModelRequest>({
    url: '/api/answer',
    unavailableMessage: '服务器暂时无法开始生成。请重试。',
    interruptedMessage: '连接在生成完成前中断。',
  });
  const { phase, controller, version, entries, error } = answer;
  const running = phase === 'running';
  const mode = sources[source];
  const mock = mode === 'mock';
  const question = drafts[mode];
  const lastSnapshot = entries.filter(({ result }) => result === 'committed' || result === 'rejected').at(-1);
  const runtimeError = lastSnapshot?.result === 'rejected' ? '最新版本未通过本地运行校验。' : null;
  const displayPhase = phase === 'complete' && runtimeError ? 'failed' : phase;
  const displayError = error ?? (phase === 'complete' ? runtimeError : null);
  const compilerDiagnostic = entries.filter(({ type }) => type === 'diagnostic').at(-1)?.detail;
  const diagnostic = compilerDiagnostic ?? (phase === 'complete' ? null : runtimeError);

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
    if (answer.start(request)) {
      setFormError(null);
      setAnswerSource(source);
    }
  }

  return (
    <main className="stream-page model-page">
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
        </div>
        <p className="model-source-note">
          {mock
            ? '离线模拟由所选场景决定输出。问题会传给本地 SDK 作为输入。'
            : '真实模式需由服务端启用并配置模型和凭据。提交会发送问题，可能产生费用。'}
        </p>
        <div className="model-composer">
          <div className="model-question-label">
            <label htmlFor="model-question">问题</label>
            <span id="model-question-length">1–{questionMaxLength} 个字符</span>
          </div>
          <textarea
            id="model-question"
            aria-describedby={`model-question-length${formError ? ' model-question-error' : ''}`}
            aria-invalid={formError ? true : undefined}
            rows={3}
            readOnly={running}
            value={question}
            placeholder="例如，用滑块把摄氏温度换算成华氏温度。"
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
            <span className="model-source" data-testid="model-source">{answerSource ?? source}</span>
          </div>
          <p className="stream-status" data-testid="model-status" data-phase={displayPhase} role="status">{statuses[displayPhase]}</p>
        </div>
        <div className="stream-preview" data-testid="model-preview">
          {controller && <RuntimeTree key={controller.answerId} controller={controller} />}
          {version === 0 && !displayError && (
            <p className="stream-empty">{phase === 'idle' ? '提交问题后，回答会显示在这里。' : '尚未收到可显示的内容。'}</p>
          )}
        </div>
        {displayError && <p className="stream-error" data-testid="model-error" role="alert">{displayError}</p>}
        {diagnostic && <p className="stream-error" data-testid="model-diagnostic">{diagnostic}</p>}
      </section>
    </main>
  );
}
