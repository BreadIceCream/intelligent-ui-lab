import { Select } from '@iui/components';
import type { ModelProtocol, RepairBlocker, RepairDecision, RepairReason, RepairStatus, StateValue, UIEvent } from '@iui/protocol';
import { Archive, Check, ChevronDown, ChevronLeft, ChevronRight, Coins, FileDown, Info, Layers, ListChecks, ListTree, ScanText, ShieldAlert, Wrench } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { repairDecisionKinds } from '../stream/repair-decisions';
import { isProgramPublication } from '../stream/repair-publications';
import { sourceLineRanges, sourcePosition, type SourceLocation } from '../stream/source-location';
import { serializeReplay, serializeSummary, summarizeExperiment } from './journal';
import { saveExperimentFile, supportsExperimentSavePicker } from './save-experiment-file';
import type { ExperimentPhase, ExperimentRecord, ExperimentStep, OperationResult, RecordedStreamMessage } from './types';
import './inspector.css';

const protocols: Record<ModelProtocol, string> = {
  cfg: 'Custom Tools + CFG',
  legacy: 'Markdown',
  json: 'Structured Outputs',
};

const phases: Record<ExperimentPhase, string> = {
  running: '正在生成',
  complete: '已完成',
  partial: '部分完成',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '生成失败',
};

const repairs: Record<RepairStatus | 'applied', string> = {
  pending: '等待修复',
  candidate: '待校验',
  applied: '已生效',
  failed: '修复失败',
  timeout: '修复超时',
  rejected: '未通过校验',
};

const decisionReasons: Record<RepairReason, string> = {
  waiting: '等待生成结束后判断',
  disabled: '自动修复未启用',
  unavailable: '修复模型不可用',
  'no-safe-edit': '没有可安全编辑的范围',
  budget: '修复请求或批次额度不足',
  declined: '模型放弃修复',
  'invalid-edit': '修改越过授权范围',
  'unsupported-effort': '修复模型不支持此推理强度，请在设置中改为默认',
  stale: '建议已过期',
  validation: '服务端校验未通过',
};

const blockerReasons: Record<RepairBlocker, string> = {
  boundary: '无法界定独立编辑范围',
  authority: '无法核定事件或宿主权限',
  effects: '修改可能影响其他数据',
  context: '必要上下文无法安全发送',
  limit: '超过局部单元上限',
};

const decisionKinds = { skipped: '未调用', declined: '已放弃', rejected: '已拒绝' };
const repairResults: Record<OperationResult['status'], string> = {
  committed: '修复已生效',
  ignored: '修复未应用',
  rejected: '修复试算未通过',
};

const operationStatuses: Record<OperationResult['status'], string> = {
  committed: '已提交',
  ignored: '已忽略',
  rejected: '已拒绝',
};

const operationDiagnostics: Record<NonNullable<OperationResult['diagnostic']>, string> = {
  program: '程序校验',
  state: '状态检查',
  event: '操作校验',
  evaluation: '本地计算',
  output: '输出检查',
  tree: '界面渲染',
};

const streamDiagnostics: Readonly<Record<string, string>> = {
  input: '输入检查',
  protocol: '输出协议',
  parse: '语法解析',
  compile: '组件编译',
  validate: '程序校验',
};

const interactions: Record<UIEvent['type'], string> = {
  change: '调整数值',
  input: '输入文本',
  check: '切换选中状态',
  select: '选择选项',
  range: '调整区间',
  multiSelect: '更改多选',
  click: '点击控件',
};

const messageTitles: Record<RecordedStreamMessage['type'], string> = {
  'answer.start': '开始生成',
  'model.delta': '原始增量',
  'repair.records': '修复记录',
  'repair.status': '修复进度',
  'repair.decision': '修复决策',
  'repair.baseline': '独立程序',
  'program.snapshot': '程序快照',
  diagnostic: '生成诊断',
  'answer.paused': '生成暂停',
  'answer.complete': '结束生成',
  'answer.error': '生成错误',
};

const filters = {
  all: '全部步骤',
  snapshots: '程序快照',
  inputs: '本地操作',
  diagnostics: '诊断',
  recovery: '修复与外观恢复',
  deltas: '原始增量',
} as const;
type Filter = keyof typeof filters;
type TokenUsage = { inputTokens?: number | bigint; outputTokens?: number | bigint };
type TokenCompleteness = Record<keyof TokenUsage, boolean>;
const tokenColumns = ['inputTokens', 'outputTokens'] as const;
type LocateDecision = (position: SourceLocation) => void;
type GenerationDiagnostic = Extract<RecordedStreamMessage, { type: 'diagnostic' }>;

function diagnosticStage(stage: string) {
  return Object.hasOwn(streamDiagnostics, stage) ? streamDiagnostics[stage] : '生成检查';
}

const filterOptions = Object.entries(filters).map(([value, label]) => ({ value, label }));
const stepsPerPage = 10;
const repairsPerPage = 20;
const numberFormat = new Intl.NumberFormat('zh-CN');
const percentFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const duration = (value: number) => `${numberFormat.format(Math.round(value))} ms`;

function Disclosure({ label, children }: { label: ReactNode; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="experiment-disclosure" onToggle={event => {
      if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
    }}>
      <summary className="experiment-disclosure-label">
        <ChevronDown size={15} aria-hidden="true" />
        {label}
      </summary>
      {open && <div className="experiment-disclosure-content">{children()}</div>}
    </details>
  );
}

function Pager({ page, count, size, setPage, label }: {
  page: number; count: number; size: number; setPage: (page: number) => void; label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const pageCount = Math.ceil(count / size);
  if (pageCount < 2) return null;

  function commit() {
    if (draft !== null && /^\d+$/.test(draft.trim())) {
      setPage(Math.max(1, Math.min(pageCount, Number(draft))) - 1);
    }
    setDraft(null);
  }

  return (
    <div className="experiment-pager" role="group" aria-label={label + '分页'}>
      <button type="button" aria-label="上一页" disabled={page === 0} onClick={() => setPage(page - 1)}>
        <ChevronLeft size={17} aria-hidden="true" />
      </button>
      <input type="text" inputMode="numeric" aria-label={label + '页码'} autoComplete="off"
        value={draft ?? String(page + 1)} onFocus={event => event.currentTarget.select()}
        onChange={event => setDraft(event.currentTarget.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape' && draft !== null) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }} />
      <span aria-live="polite">/ {pageCount} 页</span>
      <button type="button" aria-label="下一页" disabled={page + 1 === pageCount} onClick={() => setPage(page + 1)}>
        <ChevronRight size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

function Facts({ entries }: { entries: Array<[string, ReactNode]> }) {
  return (
    <dl className="experiment-facts">
      {entries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

const offlineValue = <span className="experiment-offline-value" role="img" aria-label="离线不适用">—</span>;
const unavailableValue = <span className="experiment-missing" aria-label="未取得">—</span>;

function MetricHint({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const tip = popup.current;
    const anchor = root.current?.closest('dt, h4');
    const container = tip?.offsetParent;
    if (!open || !tip || !anchor || !container) return;
    const rail = anchor.closest('.model-inspector');
    const bar = rail?.querySelector('.model-inspector-bar');
    const value = anchor.nextElementSibling;
    // 优先放在标签上方。接近吸顶栏时越过整项读数，避免挡住正在解释的数字。
    const position = () => {
      const start = anchor.getBoundingClientRect().top;
      const above = start - tip.offsetHeight - 4;
      const below = (value?.matches('dd, table') ? value : anchor).getBoundingClientRect().bottom + 4;
      const top = above >= (bar?.getBoundingClientRect().bottom ?? 0) ? above : below;
      tip.style.top = `${top - container.getBoundingClientRect().top}px`;
    };
    position();
    rail?.addEventListener('scroll', position, { passive: true });
    window.addEventListener('resize', position);
    return () => {
      rail?.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
    };
  }, [open]);
  useEffect(() => {
    if (!open || !root.current) return;
    const document = root.current.ownerDocument;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('keydown', closeOnEscape, true);
    document.addEventListener('pointerdown', closeOutside, true);
    return () => {
      document.removeEventListener('keydown', closeOnEscape, true);
      document.removeEventListener('pointerdown', closeOutside, true);
    };
  }, [open]);
  return (
    <span className="experiment-metric-hint" ref={root}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setOpen(true); }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') setOpen(false); }}>
      <button type="button" className="experiment-metric-trigger" aria-label={`说明：${label}`}
        aria-describedby={open ? id : undefined} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}>{label}<Info aria-hidden="true" /></button>
      {open && <span ref={popup} id={id} role="tooltip" className="experiment-metric-tooltip">{children}</span>}
    </span>
  );
}

function UsageRow({ name, usage, missing, total, complete, batch }: {
  batch?: { number: number; status: RepairStatus | 'applied' };
  name: ReactNode; usage?: TokenUsage | null; missing: ReactNode; total?: boolean; complete?: TokenCompleteness;
}) {
  return (
    <tr data-total={total || undefined} data-testid={batch && 'model-repair-status'}
      data-batch={batch?.number} data-status={batch?.status}>
      <th scope="row">{name}</th>
      {tokenColumns.map(column => {
        const value = usage?.[column];
        return <td key={column} data-missing={value === undefined || undefined}>
          {value === undefined ? missing : <>{numberFormat.format(value)}{complete?.[column] === false && <small>部分</small>}</>}
        </td>;
      })}
    </tr>
  );
}

function UsageTable({ children, label }: { children: ReactNode; label: string }) {
  return (
    <table className="experiment-usage" aria-label={label}>
      <thead><tr><th scope="col">来源</th><th scope="col">输入</th><th scope="col">输出</th></tr></thead>
      <tbody>{children}</tbody>
    </table>
  );
}

type Summary = ReturnType<typeof summarizeExperiment>;

function timeReading(ms: number) {
  return <>{numberFormat.format(Math.round(ms))} <small>ms</small></>;
}

function Timing({ summary, steps }: { summary: Summary; steps: readonly ExperimentStep[] }) {
  const hasSteps = steps.length > 0;
  // 这是客户端收到的第一段原文，可能只是协议标记，不能推断上游首 Token 时间。
  const firstResponse = summary.mode === 'live'
    ? steps.find(step => step.kind === 'stream' && step.message.type === 'model.delta' && step.message.delta.length > 0)
    : undefined;
  const heading = useId();
  const { elapsedMs, firstCommitMs, phase, repairElapsedMs, repairWaitMs, truncated } = summary;
  const running = phase === 'running';
  const comparable = phase === 'complete' && !truncated && elapsedMs > 0 &&
    firstCommitMs !== null && firstCommitMs >= 0 && firstCommitMs <= elapsedMs;
  const hasElapsed = !running || hasSteps || elapsedMs > 0;
  return (
    <section className="experiment-timing" aria-labelledby={heading}>
      <h4 className="experiment-sr" id={heading}>生成时间</h4>
      <dl className="experiment-facts">
        <div>
          <dt><MetricHint label="首段响应">从提交到收到第一段模型原文，包含传输时间。离线模拟无此读数。</MetricHint></dt>
          <dd>{summary.mode === 'mock' ? offlineValue : firstResponse ? timeReading(firstResponse.atMs) :
            <span className="experiment-missing">{running ? '等待响应' : '未收到'}</span>}</dd>
        </div>
        <div>
          <dt><MetricHint label="界面就绪">
            从提交到首次成功应用快照，内容可能只有文字。
            {comparable && `就绪时已用总耗时的 ${percentFormat.format(firstCommitMs / elapsedMs)}。`}
          </MetricHint></dt>
          <dd>{firstCommitMs === null ? <span className="experiment-missing">{running ? '等待界面' : '未就绪'}</span> : timeReading(firstCommitMs)}</dd>
        </div>
        <div>
          <dt><MetricHint label="总耗时">从提交到本轮生成结束，包含额外等待。运行中读数截至最近一条记录。</MetricHint></dt>
          <dd>{hasElapsed ? timeReading(elapsedMs) : <span className="experiment-missing">待记录</span>}</dd>
        </div>
        <div>
          <dt><MetricHint label="修复耗时">各批模型修复请求的累计耗时，含未生效批次。请求可与主生成重叠。</MetricHint></dt>
          <dd>{repairElapsedMs === null ? unavailableValue : timeReading(repairElapsedMs)}</dd>
        </div>
        <div>
          <dt><MetricHint label="额外等待">只计主生成结束后实际等待修复请求的时间。收到实测结果后显示。</MetricHint></dt>
          <dd>{repairWaitMs === null ? unavailableValue : timeReading(repairWaitMs)}</dd>
        </div>
      </dl>
      {phase !== 'complete' && <p className="experiment-muted">
        {running ? hasSteps ? '正在生成，耗时截至最近一条记录。' : '正在等待首条记录。' : '耗时截至生成停止。'}
      </p>}
    </section>
  );
}

function operationCounts({ committed, rejected, ignored }: Summary['inputs']) {
  return `已提交 ${committed} · 已拒绝 ${rejected}${ignored ? ` · 已忽略 ${ignored}` : ''}`;
}

function RepairBatches({ batches, models }: { batches: Summary['repairBatches']; models: readonly (string | undefined)[] }) {
  const [page, setPage] = useState(0);
  const first = page * repairsPerPage;
  return (
    <>
      <UsageTable label="逐批修复 token 用量">
        {batches.slice(first, first + repairsPerPage).map((batch, index) => (
          <UsageRow key={first + index} batch={{ number: first + index + 1, status: batch.status }} name={<>
            第 {first + index + 1} 批
            <small>{repairs[batch.status]} · {batch.count} 个目标</small>
            {batch.elapsedMs !== undefined && <small>耗时 {duration(batch.elapsedMs)}</small>}
            {models[first + index] && <small className="experiment-repair-model">{models[first + index]}</small>}
          </>} usage={batch} missing={batch.status === 'pending' ? '待返回' : '未返回'} />
        ))}
      </UsageTable>
      <Pager label="模型修复" size={repairsPerPage} page={page} count={batches.length} setPage={setPage} />
    </>
  );
}

function SourceLink({ location, onLocate }: { location: SourceLocation; onLocate?: LocateDecision }) {
  const { line, column } = location;
  const position = sourcePosition(location);
  return onLocate ? <button type="button" className="experiment-decision-location" aria-label={`定位到${position}`}
    onClick={() => onLocate({ line, column })}>{position}</button> : <span className="experiment-muted">{position}</span>;
}

function GenerationDiagnostics({ items, rawText, onLocate, readOnly }: {
  items: readonly GenerationDiagnostic[]; rawText?: string; onLocate?: LocateDecision; readOnly?: boolean;
}) {
  const [page, setPage] = useState(0);
  const first = page * repairsPerPage;
  const lines = useMemo(() => rawText ? sourceLineRanges(rawText) : [], [rawText]);
  return (
    <>
      <ul className="experiment-decisions experiment-diagnostics" data-testid="model-diagnostic" aria-label="生成诊断列表" role="list">
        {items.slice(first, first + repairsPerPage).map((item, index) => (
          <li key={first + index} data-testid="model-diagnostic-entry" data-recoverable={!!item.recoverable}>
            <div className="experiment-decision">
              <strong>{diagnosticStage(item.stage)}</strong>
              <SourceLink location={item} onLocate={lines[item.line - 1] ? onLocate : undefined} />
            </div>
            {/* 导入文件的自由文本未经本机服务端脱敏，仅展示可验证的诊断字段。 */}
            <p>{readOnly ? (item.recoverable ? '生成时已跳过局部内容。' : '此处未通过生成检查。') : item.message}</p>
          </li>
        ))}
      </ul>
      <Pager label="生成诊断" size={repairsPerPage} page={page} count={items.length} setPage={setPage} />
    </>
  );
}

function DecisionDetail({ decision, onLocate }: { decision: RepairDecision; onLocate?: LocateDecision }) {
  const { reason, blocker } = decision;
  const kind = repairDecisionKinds[reason];
  const description = reason === 'no-safe-edit' && blocker ? blockerReasons[blocker] : decisionReasons[reason];
  return (
    <div className="experiment-decision">
      <div className="experiment-decision-reason">
        <span className="experiment-decision-kind" data-decision-kind={kind}>{decisionKinds[kind]}</span>
        <span>{description}</span>
      </div>
      <SourceLink location={decision} onLocate={onLocate} />
    </div>
  );
}

function RepairDecisionList({ decisions, onLocate }: { decisions: readonly RepairDecision[]; onLocate?: LocateDecision }) {
  const [page, setPage] = useState(0);
  const first = page * repairsPerPage;
  return (
    <>
      <ol className="experiment-decisions" aria-label="修复决策列表" role="list">
        {decisions.slice(first, first + repairsPerPage).map((decision, index) => (
          <li key={first + index}><DecisionDetail decision={decision} onLocate={onLocate} /></li>
        ))}
      </ol>
      <Pager label="修复决策" size={repairsPerPage} page={page} count={decisions.length} setPage={setPage} />
    </>
  );
}

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const sum = (key: keyof TokenUsage) => a[key] === undefined && b[key] === undefined
    ? undefined : BigInt(a[key] ?? 0) + BigInt(b[key] ?? 0);
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens') };
}

function Usage({ summary }: { summary: Summary }) {
  const heading = useId();
  const offline = summary.mode === 'mock';
  const running = summary.phase === 'running';
  const batches = summary.repairBatches;
  const repairUsage = batches.reduce<TokenUsage>(addUsage, {});
  const complete = (key: keyof TokenUsage) => !summary.repairBatchesTruncated && batches.every(batch => batch[key] !== undefined);
  const repairComplete = { inputTokens: complete('inputTokens'), outputTokens: complete('outputTokens') };
  const total = addUsage(summary.mainUsage ?? {}, repairUsage);
  const hasMain = !running && summary.mainUsage !== null;
  const totalComplete = { inputTokens: hasMain && repairComplete.inputTokens, outputTokens: hasMain && repairComplete.outputTokens };
  return (
    <section className="experiment-usage-section" aria-labelledby={heading}>
      <h4 id={heading}>
        <Coins size={16} aria-hidden="true" /><MetricHint label="Token 用量">按回执统计输入和输出，含已拒绝的修复请求。实际金额以服务商账单为准。</MetricHint>
        {offline && <span className="experiment-offline-note">离线不计费</span>}
        <span className="experiment-token-total">{offline ? offlineValue : totalComplete.inputTokens && totalComplete.outputTokens
          ? numberFormat.format(BigInt(total.inputTokens ?? 0) + BigInt(total.outputTokens ?? 0))
          : running ? '待返回' : '总量未确认'}</span>
      </h4>
      <UsageTable label="主生成与合计 token 用量">
        <UsageRow name="主生成" usage={summary.mainUsage} missing={offline ? offlineValue : running ? '待返回' : '未返回'} />
        {!offline && batches.length > 0 && <UsageRow name="模型修复" usage={repairUsage} complete={repairComplete}
          missing={running ? '待返回' : '未返回'} />}
        {!offline && (batches.length > 0 || !summary.totalUsage) &&
          <UsageRow name="总量" usage={total} complete={totalComplete} missing="未能确认" total />}
      </UsageTable>
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  return <pre className="experiment-code" tabIndex={0}>{JSON.stringify(value, null, 2)}</pre>;
}

function readPreviousState(steps: readonly ExperimentStep[], index: number, keys: string[]) {
  const pending = new Set(keys);
  const before = Object.create(null) as Record<string, StateValue>;
  // 只沿时间线回查本次变动的字段，找到时便可停止。
  for (let at = index - 1; at >= 0 && pending.size; at -= 1) {
    const result = steps[at].result;
    if (result?.status !== 'committed') continue;
    for (const removed of result.removed) pending.delete(removed);
    for (const [key, value] of Object.entries(result.changes)) {
      if (!pending.delete(key)) continue;
      before[key] = value;
    }
  }
  return before;
}

function OperationDetail({ result, steps, index }: {
  result: OperationResult;
  steps: readonly ExperimentStep[];
  index: number;
}) {
  const { diagnostic } = result;
  const difference = useMemo(() => {
    const keys = [...Object.keys(result.changes), ...result.removed];
    return keys.length ? { before: readPreviousState(steps, index, keys), after: result.changes } : null;
  }, [steps, index, result]);
  const facts: Array<[string, ReactNode]> = [
    ['运行耗时', duration(result.durationMs)],
    ['已提交操作', result.eventCount],
  ];
  if (diagnostic) facts.push(['本地诊断', operationDiagnostics[diagnostic]]);
  return (
    <>
      <Facts entries={facts} />
      {difference ? (
        <dl className="experiment-change">
          <dt>变化前</dt><dd><Json value={difference.before} /></dd>
          <dt>变化后</dt><dd><Json value={difference.after} /></dd>
          {result.removed.length > 0 && <><dt>移除的字段</dt><dd><Json value={result.removed} /></dd></>}
        </dl>
      ) : <p className="experiment-muted">状态无变化。</p>}
      {result.visualRecoveryCount > 0 && (
        <>
          <p>本步外观恢复 {result.visualRecoveryCount} 项</p>
          <ul className="experiment-recoveries">
            {result.visualRecoveries.map((recovery, offset) => (
              <li key={offset}>{recovery.component} · {recovery.prop} · {recovery.code}</li>
            ))}
          </ul>
          {result.visualRecoveries.length < result.visualRecoveryCount && <p className="experiment-muted">仅保留部分外观恢复详情。</p>}
        </>
      )}
    </>
  );
}

function MessageDetail({ message, onLocateDecision }: { message: RecordedStreamMessage; onLocateDecision?: LocateDecision }) {
  switch (message.type) {
    case 'model.delta':
      return <pre className="experiment-code" tabIndex={0}>{message.delta}</pre>;
    case 'program.snapshot':
    case 'repair.baseline':
      return <Disclosure label="快照内容">{() => <Json value={message.program} />}</Disclosure>;
    case 'repair.records':
      return <Json value={message.repairs} />;
    case 'repair.decision':
      return <DecisionDetail decision={message} onLocate={onLocateDecision} />;
    case 'repair.status':
      return <Facts entries={[
        ['进度', repairs[message.status]],
        ['目标数', message.count],
        ['耗时', message.status === 'pending' ? '等待结果' : duration(message.elapsedMs)],
        ['输入 token', message.inputTokens ?? '未返回'],
        ['输出 token', message.outputTokens ?? '未返回'],
        ...(message.model ? [['修复模型', message.model] as [string, ReactNode]] : []),
      ]} />;
    case 'diagnostic':
      return <Facts entries={[
        ['类别', diagnosticStage(message.stage)],
        ['位置', sourcePosition(message)],
        ['结果', message.recoverable ? '已跳过局部内容' : '生成检查未通过'],
      ]} />;
    case 'answer.error':
      return <p>{message.partial ? '生成结束，保留已收到的内容。' : '生成未能完成。'}</p>;
    default:
      return null;
  }
}

function StepRow({ index, steps, repairSnapshot, onLocateDecision }: {
  index: number; steps: readonly ExperimentStep[]; repairSnapshot: boolean; onLocateDecision?: LocateDecision;
}) {
  const step = steps[index];
  const result = step.result;
  const title = step.kind === 'input' ? interactions[step.event.type] : messageTitles[step.message.type];
  let version: number | undefined;
  if (step.kind === 'input') version = step.version;
  else if (isProgramPublication(step.message)) version = step.message.program.version;
  else if (step.message.type === 'repair.records') version = step.message.version;
  const kind = step.kind === 'input' ? 'input' : step.message.type;
  const label = <span className="experiment-step-label" data-kind={kind}>
    <span className="experiment-step-title">
      <span>{title}</span>
      {version !== undefined && <span className="experiment-version">V{version}</span>}
      {result && <span className="experiment-step-result" data-result={result.status}>
        {kind === 'repair.baseline' ? operationStatuses[result.status] : repairSnapshot ? repairResults[result.status]
          : result.status === 'committed' ? <Check size={15} aria-label="已提交" /> : operationStatuses[result.status]}
      </span>}
    </span>
    <span className="experiment-step-time">+{duration(step.atMs)}</span>
  </span>;
  if (step.kind === 'stream' && (step.message.type === 'answer.start' || step.message.type === 'answer.paused' ||
    step.message.type === 'answer.complete')) return <div className="experiment-step-static">{label}</div>;
  return (
    <Disclosure label={label}>
      {() => <>
        {result && <p className="experiment-result-line">{operationStatuses[result.status]} · 状态版本 {result.stateRevision}</p>}
        {step.kind === 'input' ? <Json value={step.event} /> : <MessageDetail message={step.message} onLocateDecision={onLocateDecision} />}
        {result && <OperationDetail result={result} steps={steps} index={index} />}
      </>}
    </Disclosure>
  );
}

const stepMatches: Record<Exclude<Filter, 'all'>, (step: ExperimentStep) => boolean> = {
  snapshots: step => step.kind === 'stream' && step.message.type === 'program.snapshot',
  inputs: step => step.kind === 'input',
  diagnostics: step => step.result?.diagnostic !== undefined ||
    (step.kind === 'stream' && step.message.type === 'diagnostic'),
  recovery: step => (step.result?.visualRecoveryCount ?? 0) > 0 ||
    (step.kind === 'stream' && (step.message.type === 'repair.records' || step.message.type === 'repair.status' ||
      step.message.type === 'repair.decision' || step.message.type === 'repair.baseline')),
  deltas: step => step.kind === 'stream' && step.message.type === 'model.delta',
};

function Timeline({ steps, onLocateDecision }: { steps: readonly ExperimentStep[]; onLocateDecision?: LocateDecision }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [filter, page]);
  const repairSnapshots = useMemo(() => {
    const indices = new Set<number>();
    let candidate = false;
    let waitingForCommit = false;
    steps.forEach((step, index) => {
      if (step.kind !== 'stream') return;
      if (step.message.type === 'repair.status' && step.message.status === 'candidate') {
        candidate = waitingForCommit = true;
      }
      if (step.message.type !== 'program.snapshot' || !step.result) return;
      const committed = step.result.status === 'committed';
      if (candidate || (waitingForCommit && committed)) indices.add(index);
      // 后续快照携带累计修复，首次试算失败也可能在后续提交中生效。
      if (committed) waitingForCommit = false;
      candidate = false;
    });
    return indices;
  }, [steps]);
  const filtered = useMemo(() => {
    if (filter === 'all') return null;
    const matches = stepMatches[filter];
    const indices: number[] = [];
    steps.forEach((step, index) => {
      if (matches(step) || (filter === 'recovery' && repairSnapshots.has(index))) indices.push(index);
    });
    return indices;
  }, [steps, filter, repairSnapshots]);
  const first = page * stepsPerPage;
  const count = filtered?.length ?? steps.length;
  return (
    <div className="experiment-history">
      <div className="experiment-filter">
        <Select label="筛选步骤" size="sm" value={filter} options={filterOptions} onChange={value => {
          setFilter(value as Filter);
          setPage(0);
        }} />
        <span className="experiment-muted" aria-live="polite">{numberFormat.format(count)} 步</span>
      </div>
      {count > 0 ? (
        <ol ref={list} className="experiment-timeline" aria-label="运行时序" role="list" tabIndex={0}>
          {Array.from({ length: Math.min(stepsPerPage, count - first) }, (_, offset) => {
            const index = filtered ? filtered[first + offset] : first + offset;
            return <li key={index}><StepRow index={index} steps={steps} repairSnapshot={repairSnapshots.has(index)}
              onLocateDecision={onLocateDecision} /></li>;
          })}
        </ol>
      ) : <p className="experiment-muted">暂无匹配的步骤。</p>}
      <Pager key={filter} label="运行时序" size={stepsPerPage} page={page} count={count} setPage={setPage} />
    </div>
  );
}

function Downloads({ record }: { record: ExperimentRecord }) {
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const title = useId();
  const warning = useId();
  const pickerSupported = supportsExperimentSavePicker();
  const replayUnavailable = record.phase === 'running' || record.truncated;

  function closeConfirmation() {
    setConfirm(false);
    opener.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!confirm) return;
    if (replayUnavailable) {
      setConfirm(false);
      return;
    }
    // 只在主动取消时返回按钮。点按或 Tab 到其他控件时，保留新的焦点和操作。
    function dismissOutside(event: Event) {
      const target = event.target;
      if (target instanceof Node && !opener.current?.contains(target) && !card.current?.contains(target)) {
        setConfirm(false);
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeConfirmation();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [confirm, replayUnavailable]);

  async function exportFile(kind: 'summary' | 'replay') {
    if (pending.current || (kind === 'replay' && (!confirm || replayUnavailable))) return;
    pending.current = true;
    setSaving(true);
    setError(undefined);
    try {
      if (kind === 'replay') closeConfirmation();
      await saveExperimentFile(kind, () => kind === 'summary' ? serializeSummary(record) : serializeReplay(record));
    } catch {
      const action = pickerSupported ? '保存' : '下载';
      const name = kind === 'summary' ? '脱敏摘要' : '本地回放';
      setError(`无法${action}${name}，请重试。`);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="experiment-downloads">
      <div className="experiment-download-actions">
        <button type="button" className="experiment-export-summary" aria-disabled={saving || undefined}
          onClick={() => void exportFile('summary')}>
          <FileDown size={16} aria-hidden="true" />导出脱敏摘要
        </button>
        <button type="button" ref={opener} disabled={replayUnavailable} aria-disabled={saving || undefined}
          aria-haspopup="dialog" aria-controls={confirm ? dialogId : undefined} aria-expanded={confirm}
          onClick={() => {
            if (pending.current) return;
            setError(undefined);
            setConfirm(open => !open);
          }}>
          <Archive size={16} aria-hidden="true" />导出本地回放
        </button>
      </div>
      {!pickerSupported && <p className="experiment-muted">下载位置由浏览器设置决定。</p>}
      {record.phase === 'running' && !record.truncated && <p className="experiment-muted">生成结束后可导出本地回放。</p>}
      {confirm && (
        <div className="experiment-confirm" id={dialogId} ref={card} role="dialog" aria-labelledby={title} aria-describedby={warning}>
          <div className="experiment-confirm-message">
            <span className="experiment-confirm-icon"><ShieldAlert size={18} aria-hidden="true" /></span>
            <div>
              <h4 id={title}>本地回放导出确认</h4>
              <p id={warning}>文件可能包含模型原文、程序、状态和操作输入。请勿公开分享。</p>
            </div>
          </div>
          <div className="experiment-download-actions experiment-confirm-actions">
            <button type="button" onClick={closeConfirmation}>取消导出</button>
            <button type="button" className="experiment-confirm-save" onClick={() => void exportFile('replay')}>确认导出</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="experiment-alert">{error}</p>}
    </div>
  );
}

type InspectorProps = {
  record: ExperimentRecord; readOnly?: boolean; rawText?: string; runError?: string | null; onLocateDecision?: LocateDecision;
};

function inspectorEvents(steps: readonly ExperimentStep[]) {
  const diagnostics: GenerationDiagnostic[] = [];
  const decisions: RepairDecision[] = [];
  const repairModels: (string | undefined)[] = [];
  for (const step of steps) {
    if (step.kind !== 'stream') continue;
    const { message } = step;
    if (message.type === 'diagnostic') diagnostics.push(message);
    if (message.type === 'repair.decision') decisions.push(message);
    if (message.type === 'repair.status' && message.status === 'pending') repairModels.push(message.model);
  }
  return { diagnostics, decisions, repairModels };
}

// 终止时不能继续显示「等待修复」。摘要与时序仍按收到的实际事件计量。
function settledBatches({ repairBatches, phase }: Summary): Summary['repairBatches'] {
  const last = repairBatches.at(-1);
  if (phase === 'running' || !last || (last.status !== 'pending' && last.status !== 'candidate')) return repairBatches;
  const previous = repairBatches.slice(0, -1);
  return phase === 'cancelled' ? previous : [...previous, { ...last, status: 'failed' }];
}

const InspectorBody = memo(function InspectorBody({ record, readOnly, rawText, runError, onLocateDecision }: InspectorProps) {
  const heading = useId();
  const summary = useMemo(() => summarizeExperiment(record), [record]);
  const diagnosticCount = Object.values(summary.diagnostics).reduce((total, count) => total + count, 0);
  const batches = settledBatches(summary);
  const { diagnostics, decisions, repairModels } = useMemo(() => inspectorEvents(record.steps), [record.steps]);
  const version = summary.version > 0 ? `V${summary.version}` : '未就绪';
  return (
    <section aria-labelledby={heading} className="experiment-inspector">
      <header className="experiment-heading">
        <h3 id={heading}>运行记录</h3>
        <span className="experiment-phase" data-phase={record.phase}>{phases[record.phase]}</span>
      </header>
      {record.truncated && <p className="experiment-alert" role="status">记录达到上限，详情可能不完整，无法导出本地回放。</p>}
      <div className="experiment-overview">
        <div className="experiment-metrics">
          <Timing summary={summary} steps={record.steps} />
          <dl className="experiment-counts">
            <div><dt>运行诊断</dt><dd data-warning={diagnosticCount > 0}>{numberFormat.format(diagnosticCount)}</dd></div>
            <div><dt>外观恢复</dt><dd data-testid="model-visual-recovery">{numberFormat.format(summary.visualRecoveryCount)}</dd></div>
            <div><dt>模型修复</dt><dd>{summary.repairBatches.length} <small>批</small></dd></div>
          </dl>
        </div>
        <Usage summary={summary} />
        <div className="experiment-run-facts">
          <h4><Layers size={16} aria-hidden="true" />版本与操作</h4>
          <Facts entries={[
            ['输出协议', protocols[record.protocol]],
            ['界面版本', version],
            ['状态版本', summary.stateRevision],
            ['界面更新', operationCounts(summary.programs)],
            ['本地操作', operationCounts(summary.inputs)],
          ]} />
        </div>
      </div>
      {runError && <p className="experiment-alert" data-testid="model-run-error" role="status">{runError}</p>}
      <div className="experiment-sections">
        {diagnostics.length > 0 && (
          <Disclosure label={<span className="experiment-disclosure-pair">
            <ScanText aria-hidden="true" />生成诊断<span className="experiment-muted">{diagnostics.length} 条</span>
          </span>}>
            {() => <GenerationDiagnostics items={diagnostics} readOnly={readOnly}
              rawText={record.mode === 'live' ? rawText : undefined} onLocate={onLocateDecision} />}
          </Disclosure>
        )}
        {batches.length > 0 && (
          <Disclosure label={<span className="experiment-disclosure-pair">
            <Wrench aria-hidden="true" />逐批修复<span className="experiment-muted">{batches.length} 批</span>
          </span>}>
            {() => <RepairBatches batches={batches} models={repairModels} />}
          </Disclosure>
        )}
        {decisions.length > 0 && (
          <Disclosure label={<span className="experiment-disclosure-pair">
            <ListChecks aria-hidden="true" />修复决策<span className="experiment-muted">{decisions.length} 条</span>
          </span>}>
            {() => <RepairDecisionList decisions={decisions} onLocate={onLocateDecision} />}
          </Disclosure>
        )}
        <Disclosure label={<span className="experiment-disclosure-pair">
          <ListTree aria-hidden="true" />运行时序<span className="experiment-muted">{record.steps.length} 步</span>
        </span>}>
          {() => <Timeline steps={record.steps} onLocateDecision={onLocateDecision} />}
        </Disclosure>
      </div>
      {!readOnly && <Downloads record={record} />}
    </section>
  );
});

export function ExperimentInspector(props: InspectorProps) {
  return <InspectorBody key={props.record.answerId} {...props} />;
}
