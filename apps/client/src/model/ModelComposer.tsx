import { Select } from '@iui/components';
import { defaultReasoningEffort, isReasoningEffort, type ModelProtocol, type ModelRequest, type ReasoningEffort } from '@iui/protocol';
import { ArrowUp, FileUp, Info, ListChecks, RotateCcw, Settings2, Square } from 'lucide-react';
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import labCases from '../../../../fixtures/model-lab-cases.json';
import { useSettings } from '../settings/context';
import { ModelPicker } from './ModelPicker';
import './composer.css';

const sources = { 离线模拟: 'mock', 真实模式: 'live' } satisfies Record<string, ModelRequest['mode']>;
const sourceOptions = Object.keys(sources);
const scenarios = {
  温度换算: { id: 'temperature', question: '用滑块调节摄氏温度，实时显示对应的华氏温度。' },
  智能体工作流: { id: 'agent', question: '用例会改期的例子演示智能体的工作流程，让我能一步步观察它如何判断和行动。' },
  野餐采购: { id: 'cart', question: '帮我做一份野餐采购清单。调整购买数量时，帮我算出新的总价。' },
  纯文字: { id: 'prose', question: '写一份简短的学习笔记，用列表说明学习步骤，再展示一段代码示例。' },
  拒答: { id: 'refusal', question: '演示模型拒答时，页面如何提示我。' },
  中途断流: { id: 'interrupt', question: '演示温度换算生成中途断开时，已经显示的滑块还能否使用。' },
  局部错误: { id: 'invalid', question: '演示温度换算中有一个组件出错时，其他部分能否继续显示。' },
} satisfies Record<string, { id: Extract<ModelRequest, { mode: 'mock' }>['scenario']; question: string }>;
const scenarioGroups = [
  { label: '正常示例', options: ['温度换算', '智能体工作流', '野餐采购', '纯文字'] },
  { label: '异常处理', options: ['拒答', '中途断流', '局部错误'] },
] satisfies { label: string; options: Scenario[] }[];
const protocols = {
  'A · 现有 Markdown': 'legacy',
  'B · Structured Outputs': 'json',
  'C · Custom Tools + CFG': 'cfg',
} satisfies Record<string, ModelProtocol>;
const protocolOptions = Object.keys(protocols);

const questionMaxLength = 500;

const customQuestion = '自定义问题';
const caseGroups = [
  { label: '', options: [customQuestion] },
  ...['入门', '进阶', '综合'].map(label => ({
    label,
    options: labCases.filter(item => item.complexity === label).map(item => item.title),
  })),
];

type Scenario = keyof typeof scenarios;
type QuestionMode = keyof typeof sources;
type Protocol = keyof typeof protocols;

export type Submission = { question: string; protocol: Protocol } & (
  | { source: '离线模拟'; scenario: Scenario }
  | { source: '真实模式'; caseTitle?: string; model?: string; reasoningEffort: ReasoningEffort }
);

export function modelRequest({ question, protocol, ...selection }: Submission) {
  const common = { question, protocol: protocols[protocol] };
  return selection.source === '离线模拟'
    ? { ...common, mode: 'mock' as const, scenario: scenarios[selection.scenario].id }
    : { ...common, mode: 'live' as const, ...(selection.model && {
      model: selection.model, reasoningEffort: selection.reasoningEffort,
    }) };
}

const suggestions = [
  { name: '温度换算', label: '换算温度' },
  { name: '智能体工作流', label: '给例会改期' },
  { name: '野餐采购', label: '核算野餐费用' },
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
    <div className="model-settings" data-mode={sources[source]} data-protocol={protocols[protocol]}
      role="group" aria-label="回答设置">
      <Select motion="anchored" label="回答来源" value={source} options={sourceOptions} size="sm" disabled={running}
        onChange={value => onSource(value as QuestionMode)} />
      {source === '离线模拟' ? (
        <Select motion="anchored" label="模拟场景" value={scenario} groups={scenarioGroups} size="sm" disabled={running}
          onChange={value => onScenario(value as Scenario)} />
      ) : (
        <Select motion="anchored" label="测试用例" value={caseName} groups={caseGroups} size="sm" disabled={running} onChange={onCase} />
      )}
      <Select motion="anchored" label="输出协议" value={protocol} options={protocolOptions} size="sm" disabled={running}
        onChange={value => onProtocol(value as Protocol)} />
    </div>
  );
});

type ComposerProps = {
  idle: boolean;
  answerId?: string;
  running: boolean;
  restoreQuestion: Ref<(question: string) => boolean>;
  onSend: (value: Submission) => boolean;
  onCancel: () => void;
  onImport: (file: File) => void;
};

export function ModelComposer({ idle, answerId, running, restoreQuestion, onSend, onCancel, onImport }: ComposerProps) {
  const { settings, openSettings, refreshSettings } = useSettings();
  const [source, setSource] = useState<QuestionMode>('离线模拟');
  const [protocol, setProtocol] = useState<Protocol>('C · Custom Tools + CFG');
  const [scenario, setScenario] = useState<Scenario>('温度换算');
  const [selectedCase, setSelectedCase] = useState<(typeof labCases)[number]>();
  const [modelChoice, setModelChoice] = useState<string>();
  const [efforts, setEfforts] = useState<ReadonlyMap<string, ReasoningEffort>>(() => new Map());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  const sentFrom = useRef<number | null>(null);
  const questionField = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const mode = sources[source];
  const mock = mode === 'mock';
  const activeCase = mock ? undefined : selectedCase;
  const model = modelChoice && settings.models.includes(modelChoice) ? modelChoice : settings.models[0];
  const reasoningEffort = efforts.get(model) ?? defaultReasoningEffort;
  const draftKey = mock ? scenarios[scenario].id : activeCase?.id ?? mode;
  const preset = mock ? scenarios[scenario].question : activeCase?.question;
  // 发送只清空本次输入。再次选中场景时恢复预设，未发送的空草稿也要保留。
  const [sent, setSent] = useState(false);
  const question = drafts[draftKey] ?? (sent ? '' : preset ?? '');
  const canRestore = preset != null && question !== preset && (!mock || sent);
  const missingSetup = !mock && (!settings.hasApiKey || !model);
  const missingDetails = !settings.hasApiKey && !model ? '请配置 API 密钥和模型'
    : !settings.hasApiKey ? '请配置 API 密钥' : '请添加模型';

  useEffect(() => {
    const configured = new Set(settings.models);
    setModelChoice(current => current && configured.has(current) ? current : undefined);
    setEfforts(current => {
      const retained = new Map([...current].filter(([id]) => configured.has(id)));
      return retained.size === current.size ? current : retained;
    });
  }, [settings.models]);

  function chooseEffort(value: ReasoningEffort) {
    if (!model || !isReasoningEffort(value)) return;
    setEfforts(current => new Map(current).set(model, value));
  }

  const resetField = useCallback(() => {
    setFormError(null);
    if (questionField.current) questionField.current.scrollTop = 0;
  }, []);

  useImperativeHandle(restoreQuestion, () => (previousQuestion: string) => {
    if (running) return false;
    questionField.current?.focus();
    if (question === previousQuestion) return true;
    if (question) return false;
    setDrafts(previous => ({ ...previous, [draftKey]: previousQuestion }));
    resetField();
    return true;
  }, [draftKey, question, resetField, running]);

  const switchSource = useCallback((next: QuestionMode) => {
    if (source !== next) setSent(false);
    setSource(next);
    resetField();
    if (source !== next && next === '真实模式') void refreshSettings();
  }, [source, resetField, refreshSettings]);

  const switchCase = useCallback((title: string) => {
    setSent(false);
    setSelectedCase(labCases.find(item => item.title === title));
    resetField();
  }, [resetField]);

  const switchScenario = useCallback((next: Scenario) => {
    setSent(false);
    setScenario(next);
    resetField();
  }, [resetField]);

  function dismissHints(field: HTMLTextAreaElement) {
    // 键盘切回输入框不会触发原生 popover 的外部点按关闭。
    if (typeof field.hidePopover !== 'function') return;
    field.form?.querySelector<HTMLElement>('.model-hint-panel:popover-open')?.hidePopover();
  }

  function restoreCase() {
    if (running || !preset) return;
    setDrafts(previous => ({ ...previous, [draftKey]: preset }));
    resetField();
    questionField.current?.focus();
  }

  function startExample(name: Scenario) {
    switchScenario(name);
    questionField.current?.focus();
  }

  // 只在新回答时移动输入区。快速返回或停止不会截断位移动画。
  useLayoutEffect(() => {
    const start = sentFrom.current;
    sentFrom.current = null;
    const node = dock.current;
    const form = questionField.current?.form;
    if (start === null || !node || !form || !node.animate) return;
    const offset = start - form.getBoundingClientRect().top;
    if (Math.abs(offset) < 2) return;
    const move = node.animate([
      { transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' },
    ], { duration: Math.abs(offset) > 150 ? 330 : 210, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => move.cancel();
  }, [answerId]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running) return;
    const input = question.trim();
    if (!input || input.length > questionMaxLength) {
      setFormError(`请输入 1–${questionMaxLength} 个字符的问题。`);
      questionField.current?.focus();
      return;
    }

    const previousTop = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? null : event.currentTarget.getBoundingClientRect().top;
    if (onSend(source === '离线模拟'
      ? { source, protocol, question: input, scenario }
      : { source, protocol, question: input, caseTitle: activeCase?.title, model, reasoningEffort })) {
      sentFrom.current = previousTop;
      setDrafts(previous => {
        if (!(draftKey in previous)) return previous;
        const next = { ...previous };
        delete next[draftKey];
        return next;
      });
      setSent(true);
      resetField();
      questionField.current?.blur();
    }
  }

  return (
    <div className="model-dock" ref={dock}>
      {idle && <h1 className="model-welcome">模型实验</h1>}
      <form className="model-form" aria-label="提交问题" onSubmit={submit}>
        <div className="model-composer" data-compact={!idle}>
          <label className="model-sr" htmlFor="model-question">问题</label>
          <textarea
            id="model-question"
            data-mode={mode}
            ref={questionField}
            onFocus={event => dismissHints(event.currentTarget)}
            aria-describedby={`model-question-length${mock ? ' model-offline-note' : ''}${formError ? ' model-question-error' : ''}`}
            aria-invalid={formError ? true : undefined}
            rows={1}
            readOnly={running}
            value={question}
            placeholder={activeCase ? '输入问题，或恢复用例原文。' : undefined}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                if (!running && !event.repeat) event.currentTarget.form?.requestSubmit();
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
            {!mock && model && <ModelPicker models={settings.models} model={model} effort={reasoningEffort}
              disabled={running} onModel={setModelChoice} onEffort={chooseEffort} />}
            <button type="button" className="model-import model-close" disabled={running}
              title="导入本地回放" aria-label="导入本地回放" onClick={() => filePicker.current?.click()}>
              <FileUp size={19} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
        {formError && <p id="model-question-error" className="stream-error" role="alert">{formError}</p>}
        <div className="model-hints">
          {canRestore && !running && (
            <button type="button" className="model-example" onClick={restoreCase}><RotateCcw size={14} aria-hidden="true" />恢复原文</button>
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
          {mock ? <p id="model-offline-note" className="model-source-note">输出仅取决于所选场景，与输入无关，不调用模型。</p> : (
            <div className="model-hint model-source-note">
              <button type="button" popoverTarget="model-cost">
                <Info size={15} aria-hidden="true" />可能产生费用
              </button>
              <div id="model-cost" className="model-hint-panel" popover="auto">
                <strong>真实模式费用说明</strong>
                <p>提交会将问题发送至模型。按需查阅组件可能增加模型请求和用量。启用模型修复后可能产生额外费用，修复请求次数上限由服务端配置决定。</p>
              </div>
            </div>
          )}
          {missingSetup && (
            <div className="model-config-notice">
              <span>{missingDetails}</span>
              <button type="button" onClick={() => openSettings()}><Settings2 size={15} aria-hidden="true" />去设置</button>
            </div>
          )}
        </div>
      </form>
      {idle && mock && (
        <div className="model-starters" role="group" aria-label="离线示例">
          {suggestions.map(example => (
            <button key={example.name} type="button" aria-label={`填入${example.name}示例`}
              data-scene={scenarios[example.name].id} onClick={() => startExample(example.name)}>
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
