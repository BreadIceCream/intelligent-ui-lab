import {
  ArrowRight,
  Clock3,
  CodeXml,
  Columns2,
  RotateCcw,
  ShoppingBag,
  Thermometer,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { dualAnswerReplay, failureReplay, multiControlReplay, temperatureReplay } from '../../../../fixtures/runtime';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { RuntimeTree } from './RuntimeTree';
import './replay.css';

type Fixture = (typeof temperatureReplay)[number];
type Result = Awaited<ReturnType<RuntimeController['apply']>>;
type Diagnostic = NonNullable<ReturnType<RuntimeController['getSnapshot']>['diagnostic']>;

interface Step {
  fixture: Fixture;
  label: string;
}

interface Lane {
  title: string;
  answerId: string;
  steps: readonly Step[];
}

function lane(title: string, fixtures: readonly Fixture[], labels: readonly string[]): Lane {
  return { title, answerId: fixtures[0].answerId, steps: fixtures.map((fixture, index) => ({ fixture, label: labels[index] })) };
}

const temperatureLabels = ['显示说明', '加入滑块', '计算华氏温度', '显示换算结果'];

const scenarios = [
  {
    id: 'temperature', label: '温度换算', icon: Thermometer,
    note: '在 V2 将摄氏温度调到 30，再推进两版，观察华氏读数何时出现。',
    lanes: [lane('回答', temperatureReplay, temperatureLabels)],
  },
  {
    id: 'coffee', label: '咖啡采购', icon: ShoppingBag,
    note: '延时推进后，可在采购备注中选择一段文字。V2 会在输入框前插入提示，保留其焦点和选区。',
    lanes: [lane('回答', multiControlReplay, ['填写采购单', '加入批量折扣'])],
  },
  {
    id: 'dual', label: '双回答', icon: Columns2,
    note: '分别推进两条回答，再改动一边的温度，观察两边是否各自保留状态。',
    lanes: [lane('回答 A', dualAnswerReplay.A, temperatureLabels), lane('回答 B', dualAnswerReplay.B, temperatureLabels)],
  },
  {
    id: 'recovery', label: '失败恢复', icon: RotateCcw,
    note: '第一份 V3 快照会失败。此时仍可调整温度，再推进修正后的 V3，查看最新输入对应的读数。',
    lanes: [lane('回答', [failureReplay.initial, failureReplay.failure, failureReplay.recovered], ['准备滑块', '提交错误版本', '修正同一版本'])],
  },
];

interface Launch {
  generation: number;
  candidate: unknown;
  fromReplay: boolean;
}

interface Session {
  launch: Launch;
  controller: RuntimeController;
  initialResult: Promise<Result | null>;
}

const phaseLabels: Record<Diagnostic['phase'], string> = {
  program: '快照校验失败',
  state: '状态校验失败',
  event: '事件校验失败',
  evaluation: '程序执行失败',
  output: '派生值校验失败',
  tree: '预览校验失败',
};

function json(value: unknown) {
  return JSON.stringify(value, null, 2) ?? '';
}

function DiagnosticNotice({ diagnostic }: { diagnostic: Diagnostic }) {
  const { message, phase, version, path, nodeId, stateId } = diagnostic;

  return (
    <div className="runtime-diagnostic" role="alert">
      <TriangleAlert size={18} strokeWidth={1.75} aria-hidden="true" />
      <div>
        <strong>{phaseLabels[phase]}</strong>
        <p>{message}</p>
        <div className="runtime-diagnostic-fields">
          <code data-testid="runtime-diagnostic-phase">{phase}</code>
          {version !== null && <code>V{version}</code>}
          <code>{path}</code>
          {nodeId && <code>{nodeId}</code>}
          {stateId && <code>{stateId}</code>}
        </div>
      </div>
    </div>
  );
}

function RuntimeAnswer({ lane: activeLane }: { lane: Lane }) {
  const { title, answerId, steps } = activeLane;
  const titleId = useId();
  const [launch, setLaunch] = useState<Launch>({ generation: 0, candidate: steps[0].fixture, fromReplay: true });
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    const controller = new RuntimeController(answerId, new WorkerEngine());
    const initialResult = controller.apply(launch.candidate).catch(() => null);
    setSession({ launch, controller, initialResult });
    return () => controller.dispose();
  }, [answerId, launch]);

  function restart(candidate: unknown, fromReplay: boolean) {
    setLaunch((previous) => ({ generation: previous.generation + 1, candidate, fromReplay }));
  }

  return (
    <article className="runtime-answer" aria-labelledby={titleId}>
      {session?.launch === launch ? (
        <AnswerSession
          key={launch.generation}
          session={session}
          title={title}
          titleId={titleId}
          steps={steps}
          onRestart={restart}
        />
      ) : (
        <div className="runtime-answer-head">
          <div className="runtime-answer-title"><h2 id={titleId}>{title}</h2></div>
          <p className="runtime-status" role="status">准备运行时…</p>
        </div>
      )}
    </article>
  );
}

function AnswerSession({ session, title, titleId, steps, onRestart }: {
  session: Session;
  title: string;
  titleId: string;
  steps: readonly Step[];
  onRestart: (candidate: unknown, fromReplay: boolean) => void;
}) {
  const { controller, launch, initialResult } = session;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [failedStep, setFailedStep] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(true);
  const [scheduled, setScheduled] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [manualStatus, setManualStatus] = useState('');
  const [loadError, setLoadError] = useState(false);
  const mounted = useRef(false);
  const busy = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let observing = true;
    mounted.current = true;

    void initialResult.then((result) => {
      if (!observing) return;
      busy.current = false;
      setSubmitting(false);
      if (!result) setLoadError(true);
      else if (!launch.fromReplay) setManualStatus(submissionMessage(result));
    });

    return () => {
      observing = false;
      mounted.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [initialResult, launch.fromReplay]);

  // 检查器可以跳版。依据实际提交的版本推进，只有预设的失败步骤需要同版本重试。
  const currentIndex = steps.map(({ fixture }) => fixture.version).lastIndexOf(snapshot.version);
  const nextIndex = steps.findIndex(({ fixture }, index) =>
    fixture.version > snapshot.version &&
    !(index === failedStep && steps[index + 1]?.fixture.version === fixture.version));
  const next = steps[nextIndex];
  const activeProgram = snapshot.program ?? launch.candidate;
  const source = draft ?? json(activeProgram);

  async function submit(candidate: unknown, replaying: boolean) {
    if (busy.current || timer.current !== null) return;
    busy.current = true;
    setSubmitting(true);
    setLoadError(false);
    setManualStatus('');
    try {
      const result = await controller.apply(candidate);
      if (!mounted.current) return;
      if (replaying && result.status === 'rejected') setFailedStep(nextIndex);
      if (!replaying) setManualStatus(submissionMessage(result));
    } catch {
      if (mounted.current) setLoadError(true);
    } finally {
      if (mounted.current) {
        busy.current = false;
        setSubmitting(false);
      }
    }
  }

  function advance() {
    if (next) void submit(next.fixture, true);
  }

  function toggleSchedule() {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
      setScheduled(false);
      return;
    }
    if (busy.current || !next) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      setScheduled(false);
      void submit(next.fixture, true);
    }, 2000);
    setScheduled(true);
  }

  function submitManual(fromEmpty: boolean) {
    if (busy.current || timer.current !== null) return;
    let candidate: unknown;
    try {
      candidate = JSON.parse(source);
    } catch {
      setManualStatus('快照 JSON 格式无效。');
      return;
    }
    if (fromEmpty) onRestart(candidate, false);
    else void submit(candidate, false);
  }

  function loadEditor(candidate: unknown) {
    setDraft(json(candidate));
    setManualStatus('');
  }

  let status = next ? `下一步：${next.label}` : '回放结束，可继续操作预览中的控件。';
  if (scheduled) status = '将在 2 秒后推进，可以继续操作预览。';
  if (submitting) status = '正在尝试候选快照…';
  if (loadError) status = '未能应用候选快照，可重试或重置回放。';

  return (
    <>
      <div className="runtime-answer-head">
        <div className="runtime-answer-title">
          <h2 id={titleId}>{title}</h2>
          <span className="runtime-version" data-testid="runtime-version">V{snapshot.version}</span>
        </div>
        <button className="runtime-button" type="button" onClick={() => onRestart(steps[0].fixture, true)}>
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />重置回放
        </button>
      </div>

      <ol className="runtime-timeline" aria-label="快照顺序">
        {steps.map(({ fixture, label }, index) => {
          const current = index === currentIndex;
          return (
            <li
              key={index}
              aria-current={current ? 'step' : undefined}
              data-status={current ? 'current' : fixture.version <= snapshot.version ? 'complete' : 'pending'}
              data-result={index === failedStep && !current ? 'rejected' : undefined}
            >
              <span className="runtime-step-id">V{fixture.version}</span>
              <span className="runtime-step-label">{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="runtime-controls">
        <button className="runtime-button runtime-primary" type="button" disabled={!next || submitting || scheduled} onClick={advance}>
          推进下一版<ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button className="runtime-button" type="button" disabled={!next || submitting} onClick={toggleSchedule}>
          <Clock3 size={16} strokeWidth={1.75} aria-hidden="true" />{scheduled ? '取消延时推进' : '2 秒后推进'}
        </button>
        <p className="runtime-status" role="status">{status}</p>
      </div>

      {snapshot.diagnostic && <DiagnosticNotice diagnostic={snapshot.diagnostic} />}

      <div className="runtime-workbench">
        <section className="runtime-preview" aria-label="回答预览">
          <h3 className="runtime-section-heading">界面预览</h3>
          <div className="runtime-preview-body" data-testid="runtime-preview">
            {!snapshot.tree && <p className="runtime-empty">{submitting ? '正在准备预览…' : '暂无可预览的已提交快照。'}</p>}
            <RuntimeTree controller={controller} />
          </div>
        </section>
        <aside className="runtime-observations" aria-label="运行数据">
          <h3 className="runtime-section-heading">运行数据</h3>
          <div className="runtime-metric"><h4>状态</h4><pre data-testid="runtime-state">{json(snapshot.state)}</pre></div>
          <div className="runtime-metric"><h4>派生值</h4><pre data-testid="runtime-outputs">{json(snapshot.outputs)}</pre></div>
          <div className="runtime-metric">
            <div className="runtime-metric-heading">
              <h4>最近一次事件</h4>
              <span className="runtime-count">共 <span data-testid="runtime-event-count">{snapshot.eventCount}</span> 次</span>
            </div>
            <pre data-testid="runtime-last-event">{json(snapshot.lastEvent)}</pre>
          </div>
        </aside>
      </div>

      <details className="runtime-snapshot" open={!launch.fromReplay || undefined}>
        <summary><CodeXml size={16} strokeWidth={1.75} aria-hidden="true" />快照检查器</summary>
        <div className="runtime-snapshot-body">
          <div className="runtime-snapshot-actions">
            <button className="runtime-button" type="button" onClick={() => loadEditor(activeProgram)}>加载当前快照</button>
            <button className="runtime-button" type="button" disabled={!next} onClick={() => next && loadEditor(next.fixture)}>
              加载下一版快照
            </button>
          </div>
          <textarea
            className="runtime-editor"
            aria-label="程序快照 JSON"
            value={source}
            wrap="off"
            rows={12}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="runtime-snapshot-actions">
            <button className="runtime-button runtime-primary" type="button" disabled={submitting || scheduled} onClick={() => submitManual(false)}>
              提交候选
            </button>
            <button className="runtime-button" type="button" disabled={submitting || scheduled} onClick={() => submitManual(true)}>
              从空回答提交
            </button>
          </div>
          <p className="runtime-snapshot-message" role="status" data-testid="runtime-snapshot-status">{manualStatus}</p>
        </div>
      </details>
    </>
  );
}

function submissionMessage(result: Result) {
  if (result.status === 'committed') return '候选快照已提交。';
  if (result.status === 'ignored') return '已忽略重复或更早的版本。';
  return '候选快照未提交。';
}

export function ReplayPage() {
  const [scene, setScene] = useState(scenarios[0]);

  return (
    <main className="runtime-page">
      <header className="runtime-intro">
        <h1>程序回放</h1>
        <p>逐版提交程序快照，观察控件、状态和派生值如何更新。</p>
      </header>
      <div className="runtime-scenes" role="group" aria-label="回放场景">
        {scenarios.map((option) => (
          <button className="runtime-scene-button" type="button" key={option.id} aria-pressed={option === scene} onClick={() => setScene(option)}>
            <option.icon size={18} strokeWidth={1.75} aria-hidden="true" />{option.label}
          </button>
        ))}
      </div>
      <section className="runtime-scene" aria-label={scene.label}>
        <p className="runtime-scene-note">{scene.note}</p>
        <div className="runtime-answers" data-dual={scene.lanes.length > 1} key={scene.id}>
          {scene.lanes.map((entry) => <RuntimeAnswer key={entry.answerId} lane={entry} />)}
        </div>
      </section>
    </main>
  );
}
