import { Select } from '@iui/components';
import type { ModelProtocol, ModelRequest } from '@iui/protocol';
import { ArrowUp, FileUp, Info, ListChecks, RotateCcw, Square } from 'lucide-react';
import { memo, useCallback, useRef, useState, type FormEvent } from 'react';
import labCases from '../../../../fixtures/model-lab-cases.json';
import './composer.css';

const sources = { 离线模拟: 'mock', 真实模式: 'live' } satisfies Record<string, ModelRequest['mode']>;
const sourceOptions = Object.keys(sources);
const scenarios = {
  温度换算: 'temperature',
  智能体工作流: 'agent',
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

const questionMaxLength = 500;

const customQuestion = '自定义问题';
const caseOptions = [customQuestion, ...labCases.map(item => item.title)];
const evaluationPrompt = labCases.find(item => item.id === 'LAB')!.question;

type Scenario = keyof typeof scenarios;
type QuestionMode = keyof typeof sources;
type Protocol = keyof typeof protocols;

export type Submission = { question: string; protocol: Protocol } & (
  | { source: '离线模拟'; scenario: Scenario }
  | { source: '真实模式'; caseTitle?: string }
);

export function modelRequest({ question, protocol, ...selection }: Submission) {
  const common = { question, protocol: protocols[protocol] };
  return selection.source === '离线模拟'
    ? { ...common, mode: 'mock' as const, scenario: scenarios[selection.scenario] }
    : { ...common, mode: 'live' as const };
}

const suggestions = [
  { name: '温度换算', label: '换算温度', question: '用滑块调节摄氏温度，实时显示对应的华氏温度。' },
  { name: '智能体工作流', label: '给例会改期', question: '用例会改期的例子演示智能体的工作流程，让我能一步步观察它如何判断和行动。' },
  { name: '野餐采购', label: '核算野餐费用', question: '帮我做一份野餐采购清单。调整购买数量时，帮我算出新的总价。' },
] as const;

// 每幅微型示意图只是按钮内的插图，只有按钮本身参与键盘导航。
function ExampleArt({ scene }: { scene: typeof suggestions[number]['name'] }) {
  return (
    <svg width="60" height="30" viewBox="0 0 60 30" fill="none" aria-hidden="true" strokeLinecap="round">
      {scene === '温度换算' ? <>
        <path d="M6 15H54" stroke="currentColor" strokeOpacity=".17" strokeWidth="8" />
        <path d="M6 15H35" stroke="currentColor" strokeWidth="8" />
        <circle cx="35" cy="15" r="8.5" fill="var(--iui-surface)" stroke="currentColor" strokeWidth="2" />
      </> : scene === '智能体工作流' ? <>
        <path d="M12 15H23Q29 15 29 9V8Q29 5 32 5H45M23 15Q29 15 29 21V22Q29 25 32 25H45"
          stroke="currentColor" strokeWidth="2" />
        <rect x="2" y="9" width="14" height="12" rx="4" fill="currentColor" />
        <rect x="42" y="1" width="15" height="9" rx="3.5" fill="currentColor" fillOpacity=".15" stroke="currentColor" strokeWidth="1.75" />
        <rect x="42" y="20" width="15" height="9" rx="3.5" fill="currentColor" />
      </> : <>
        <rect x="6" y="15" width="12" height="12" rx="3" fill="currentColor" fillOpacity=".32" />
        <rect x="24" y="3" width="12" height="24" rx="3" fill="currentColor" />
        <rect x="42" y="9" width="12" height="18" rx="3" fill="currentColor" fillOpacity=".65" />
      </>}
    </svg>
  );
}

const ComposerSettings = memo(function ComposerSettings({
  source, scenario, caseName, protocol, running, onSource, onScenario, onCase, onProtocol,
}: {
  source: QuestionMode;
  scenario: Scenario;
  caseName: string;
  protocol: Protocol;
  running: boolean;
  onSource: (source: QuestionMode) => void;
  onScenario: (scenario: Scenario) => void;
  onCase: (name: string) => void;
  onProtocol: (protocol: Protocol) => void;
}) {
  return (
    <div className="model-settings" data-mode={sources[source]} data-protocol={protocols[protocol]}>
      <Select label="回答来源" value={source} options={sourceOptions} size="sm" disabled={running}
        onChange={value => onSource(value as QuestionMode)} />
      {source === '离线模拟' ? (
        <Select label="模拟场景" value={scenario} options={scenarioOptions} size="sm" disabled={running}
          onChange={value => onScenario(value as Scenario)} />
      ) : (
        <Select label="测试用例" value={caseName} options={caseOptions} size="sm" disabled={running} onChange={onCase} />
      )}
      <Select label="输出协议" value={protocol} options={protocolOptions} size="sm" disabled={running}
        onChange={value => onProtocol(value as Protocol)} />
    </div>
  );
});

type ComposerProps = {
  submitted?: string;
  running: boolean;
  onSend: (value: Submission) => boolean;
  onCancel: () => void;
  onImport: (file: File) => void;
};

export function ModelComposer({ submitted, running, onSend, onCancel, onImport }: ComposerProps) {
  const [source, setSource] = useState<QuestionMode>('离线模拟');
  const [protocol, setProtocol] = useState<Protocol>('C · Custom Tools + CFG');
  const [scenario, setScenario] = useState<Scenario>('温度换算');
  const [selectedCase, setSelectedCase] = useState<(typeof labCases)[number]>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const questionField = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const idle = submitted === undefined;
  const mode = sources[source];
  const mock = mode === 'mock';
  const activeCase = mock ? undefined : selectedCase;
  const draftKey = mock ? scenarios[scenario] : activeCase?.id ?? mode;
  const question = drafts[draftKey] ?? activeCase?.question ?? '';
  const edited = activeCase && question !== activeCase.question;
  const canComplete = !mock && !activeCase && !running && question === '';

  const resetField = useCallback(() => {
    setFormError(null);
    if (questionField.current) questionField.current.scrollTop = 0;
  }, []);

  const switchSource = useCallback((next: QuestionMode) => {
    setSource(next);
    resetField();
  }, [resetField]);

  const switchCase = useCallback((title: string) => {
    setSelectedCase(labCases.find(item => item.title === title));
    resetField();
  }, [resetField]);

  const switchScenario = useCallback((next: Scenario) => {
    // 用菜单更换模拟输出时可沿用手头的问题，返回已有场景则恢复它的独立草稿。
    const key = scenarios[next];
    setDrafts(previous => {
      const current = previous[scenarios[scenario]];
      if (previous[key] !== undefined || !current || suggestions.some(item => item.question === current)) return previous;
      return { ...previous, [key]: current };
    });
    setScenario(next);
    resetField();
  }, [scenario, resetField]);

  function dismissHints(field: HTMLTextAreaElement) {
    // 键盘切回输入框不会触发原生 popover 的外部点按关闭。
    if (typeof field.hidePopover !== 'function') return;
    field.form?.querySelector<HTMLElement>('.model-hint-panel:popover-open')?.hidePopover();
  }

  function fillExample() {
    if (running || mock) return;
    setDrafts(previous => ({ ...previous, [draftKey]: activeCase?.question ?? evaluationPrompt }));
    resetField();
    questionField.current?.focus();
  }

  function startExample({ name, question: example }: typeof suggestions[number]) {
    const key = scenarios[name];
    setScenario(name);
    setDrafts(previous => previous[key]?.trim() ? previous : { ...previous, [key]: example });
    resetField();
    questionField.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running) return;
    const input = question.trim();
    if (!input || input.length > questionMaxLength) {
      setFormError(`请输入 1–${questionMaxLength} 个字符的问题。`);
      questionField.current?.focus();
      return;
    }

    if (onSend(source === '离线模拟'
      ? { source, protocol, question: input, scenario }
      : { source, protocol, question: input, caseTitle: activeCase?.title })) {
      resetField();
      questionField.current?.blur();
    }
  }

  const offlineHint = scenario === '温度换算' ? '例如，用滑块把摄氏温度换算成华氏温度。'
    : suggestions.find(item => item.name === scenario)?.question ?? '输入这次演示的问题。';

  return (
    <div className="model-dock">
      {idle && <h1 className="model-welcome">模型实验</h1>}
      <form className="model-form" aria-label="提交问题" onSubmit={submit}>
        <div className="model-composer" data-compact={!idle}>
          <label className="model-sr" htmlFor="model-question">问题</label>
          <textarea
            id="model-question"
            data-mode={mode}
            ref={questionField}
            onFocus={event => dismissHints(event.currentTarget)}
            aria-describedby={`model-question-length${canComplete ? ' model-example' : ''}${formError ? ' model-question-error' : ''}`}
            aria-invalid={formError ? true : undefined}
            rows={1}
            data-submitted={submitted === question.trim()}
            readOnly={running}
            value={question}
            placeholder={mock ? offlineHint : activeCase ? '输入问题，或恢复用例原文。' : evaluationPrompt}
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
              dismissHints(event.currentTarget);
              const value = event.currentTarget.value;
              setDrafts((previous) => ({ ...previous, [draftKey]: value }));
              if (formError) setFormError(null);
            }}
          />
          <div className="model-tools">
            {/* 用不同节点，避免取消点击的默认动作落到切换后的提交按钮。 */}
            {running ? (
              <button key="cancel" type="button" className="model-round model-stop" aria-label="取消" title="停止生成" onClick={onCancel}>
                <Square size={14} fill="currentColor" aria-hidden="true" />
              </button>
            ) : (
              <button key="send" type="submit" className="model-round model-send" aria-label="提交问题" title="发送问题 (Enter)">
                <ArrowUp size={21} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
            <ComposerSettings source={source} scenario={scenario} caseName={activeCase?.title ?? customQuestion}
              protocol={protocol} running={running} onSource={switchSource} onScenario={switchScenario}
              onCase={switchCase} onProtocol={setProtocol} />
            <button type="button" className="model-import model-close" disabled={running}
              title="导入本地回放" aria-label="导入本地回放" onClick={() => filePicker.current?.click()}>
              <FileUp size={19} strokeWidth={1.75} aria-hidden="true" />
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
            <button type="button" className="model-example" onClick={fillExample}><RotateCcw size={14} aria-hidden="true" />恢复原文</button>
          )}
          <span id="model-question-length" title={`可输入 1–${questionMaxLength} 个字符`}>{question.trim().length} / {questionMaxLength}</span>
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
          {mock ? <p className="model-source-note">仅演示所选场景，不调用模型</p> : (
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
      {idle && mock && (
        <div className="model-starters" role="group" aria-label="离线示例">
          {suggestions.map(example => (
            <button key={example.name} type="button" aria-label={`填入${example.name}示例`}
              data-scene={scenarios[example.name]} onClick={() => startExample(example)}>
              <ExampleArt scene={example.name} />
              <span>{example.label}</span>
            </button>
          ))}
        </div>
      )}
      <input ref={filePicker} type="file" accept=".json,application/json" hidden
        aria-label="导入本地回放" disabled={running} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file && !running) onImport(file);
        }} />
    </div>
  );
}
