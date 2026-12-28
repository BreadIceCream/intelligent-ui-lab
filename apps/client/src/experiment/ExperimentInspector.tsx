import type { ModelProtocol, RepairStatus, StateValue, UIEvent } from '@iui/protocol';
import { Archive, ChevronDown, FileDown, ShieldAlert } from 'lucide-react';
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { serializeReplay, serializeSummary, summarizeExperiment } from './journal';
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

const pageSize = 20;
const numberFormat = new Intl.NumberFormat('zh-CN');
const duration = (value: number) => `${numberFormat.format(Math.round(value))} ms`;

function saveJson(fileName: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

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

function Pager({ page, count, setPage }: { page: number; count: number; setPage: (page: number) => void }) {
  const pageCount = Math.ceil(count / pageSize);
  if (pageCount < 2) return null;
  return (
    <div className="experiment-pager">
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
      <span aria-live="polite">{page + 1} / {pageCount} 页</span>
      <button type="button" disabled={page === pageCount - 1} onClick={() => setPage(page + 1)}>下一页</button>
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

function UsageRow({ name, usage, missing, total }: { name: ReactNode; usage?: TokenUsage | null; missing: string; total?: boolean }) {
  return (
    <tr data-total={total || undefined}>
      <th scope="row">{name}</th>
      <td data-missing={usage?.inputTokens === undefined || undefined}>{usage?.inputTokens === undefined ? missing : numberFormat.format(usage.inputTokens)}</td>
      <td data-missing={usage?.outputTokens === undefined || undefined}>{usage?.outputTokens === undefined ? missing : numberFormat.format(usage.outputTokens)}</td>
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

function Timing({ summary, hasSteps }: { summary: Summary; hasSteps: boolean }) {
  const heading = useId();
  const { elapsedMs, firstCommitMs, phase, truncated } = summary;
  const running = phase === 'running';
  const comparable = phase === 'complete' && !truncated && elapsedMs > 0 &&
    firstCommitMs !== null && firstCommitMs >= 0 && firstCommitMs <= elapsedMs;
  const hasElapsed = !running || hasSteps || elapsedMs > 0;
  return (
    <section className="experiment-timing" aria-labelledby={heading}>
      <h4 id={heading}>生成时间</h4>
      <Facts entries={[
        ['首个程序提交', firstCommitMs === null ? <span className="experiment-missing">尚未提交</span> : duration(firstCommitMs)],
        ['生成耗时', hasElapsed ? duration(elapsedMs) : <span className="experiment-missing">待记录</span>],
      ]} />
      {comparable ? (
        <>
          <div className="experiment-timing-scale" aria-hidden="true">
            <div className="experiment-timing-track">
              <span className="experiment-timing-marker" style={{ insetInlineStart: `${firstCommitMs / elapsedMs * 100}%` }} />
            </div>
            <div className="experiment-timing-labels"><span>提交问题</span><span>生成完成</span></div>
          </div>
          <p className="experiment-muted">蓝点标记首个程序提交。两项时间均从提交问题开始计量。</p>
        </>
      ) : (
        <p className="experiment-muted">
          {running ? hasSteps ? '正在生成，耗时截至最近一条记录。' : '正在等待首条记录。'
            : phase !== 'complete' ? '耗时截至生成停止。'
              : truncated ? '记录不完整，无法比较两个时间点。'
                : firstCommitMs === null ? '本轮没有程序提交记录。' : '本轮没有可比较的时间区间。'}
        </p>
      )}
    </section>
  );
}

function operationCounts({ committed, rejected, ignored }: Summary['inputs']) {
  return `已提交 ${committed} · 已拒绝 ${rejected}${ignored ? ` · 已忽略 ${ignored}` : ''}`;
}

function RepairBatches({ batches }: { batches: Summary['repairBatches'] }) {
  const [page, setPage] = useState(0);
  const first = page * pageSize;
  return (
    <>
      <UsageTable label="逐批修复 token 用量">
        {batches.slice(first, first + pageSize).map((batch, index) => (
          <UsageRow key={first + index} name={<>
            第 {first + index + 1} 批
            <small>{repairs[batch.status]} · {batch.count} 个目标</small>
            {batch.elapsedMs !== undefined && <small>耗时 {duration(batch.elapsedMs)}</small>}
          </>} usage={batch} missing={batch.status === 'pending' ? '待返回' : '未返回'} />
        ))}
      </UsageTable>
      <Pager page={page} count={batches.length} setPage={setPage} />
    </>
  );
}

function Usage({ summary }: { summary: Summary }) {
  const heading = useId();
  const mock = summary.mode === 'mock';
  const running = summary.phase === 'running';
  const batches = summary.repairBatches;
  // 各字段独立统计。使用 bigint 保留各批有效计数之和的精度。
  const knownUsage = batches.reduce<TokenUsage>((known, batch) => ({
    inputTokens: batch.inputTokens === undefined ? known.inputTokens : BigInt(known.inputTokens ?? 0) + BigInt(batch.inputTokens),
    outputTokens: batch.outputTokens === undefined ? known.outputTokens : BigInt(known.outputTokens ?? 0) + BigInt(batch.outputTokens),
  }), { ...summary.mainUsage });
  const partial = knownUsage.inputTokens !== undefined || knownUsage.outputTokens !== undefined;
  const showPartial = !summary.totalUsage && partial && !mock;
  return (
    <section className="experiment-usage-section" aria-labelledby={heading}>
      <h4 id={heading}>Token 用量</h4>
      {!mock && <p className="experiment-muted">主生成和逐批修复分别读取模型返回的用量。</p>}
      <UsageTable label="主生成与合计 token 用量">
        <UsageRow name="主生成" usage={summary.mainUsage} missing={mock ? '不适用' : running ? '待返回' : '未返回'} />
        <UsageRow name="总量" usage={summary.totalUsage} missing={mock ? '不适用' : '未能确认'} total />
        {showPartial && <UsageRow name="已知用量（部分）" usage={knownUsage} missing="未返回" />}
      </UsageTable>
      {batches.length > 0 ? (
        <Disclosure label={<span className="experiment-disclosure-pair">逐批修复 <span className="experiment-muted">{batches.length} 批</span></span>}>
          {() => <RepairBatches batches={batches} />}
        </Disclosure>
      ) : <p className="experiment-muted">{mock ? '模型修复不适用。' : '暂无模型修复批次。'}</p>}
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
    ['状态版本', result.stateRevision],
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

function MessageDetail({ message }: { message: RecordedStreamMessage }) {
  switch (message.type) {
    case 'model.delta':
      return <pre className="experiment-code" tabIndex={0}>{message.delta}</pre>;
    case 'program.snapshot':
      return <Disclosure label="快照内容">{() => <Json value={message.program} />}</Disclosure>;
    case 'repair.records':
      return <Json value={message.repairs} />;
    case 'repair.status':
      return <Facts entries={[
        ['进度', repairs[message.status]],
        ['目标数', message.count],
        ['耗时', message.status === 'pending' ? '等待结果' : duration(message.elapsedMs)],
        ['输入 token', message.inputTokens ?? '未返回'],
        ['输出 token', message.outputTokens ?? '未返回'],
      ]} />;
    case 'diagnostic':
      return <Facts entries={[
        ['类别', Object.hasOwn(streamDiagnostics, message.stage) ? streamDiagnostics[message.stage] : '生成检查'],
        ['位置', `第 ${message.line} 行${message.column === undefined ? '' : `第 ${message.column} 列`}`],
        ['结果', message.recoverable ? '已跳过局部内容' : '生成检查未通过'],
      ]} />;
    case 'answer.error':
      return <p>{message.partial ? '生成结束，保留已收到的内容。' : '生成未能完成。'}</p>;
    default:
      return null;
  }
}

function StepRow({ index, steps }: { index: number; steps: readonly ExperimentStep[] }) {
  const step = steps[index];
  const result = step.result;
  const title = step.kind === 'input' ? interactions[step.event.type] : messageTitles[step.message.type];
  let version: number | undefined;
  if (step.kind === 'input') version = step.version;
  else if (step.message.type === 'program.snapshot') version = step.message.program.version;
  else if (step.message.type === 'repair.records') version = step.message.version;
  const label = <span className="experiment-step-label">
    <span>{title}{version !== undefined && <span className="experiment-muted"> V{version}</span>}</span>
    <span className="experiment-step-time">+{duration(step.atMs)}</span>
    {result && <span className="experiment-step-result" data-result={result.status}>
      {operationStatuses[result.status]} · 状态版本 {result.stateRevision}
    </span>}
  </span>;
  if (step.kind === 'stream' && (step.message.type === 'answer.start' || step.message.type === 'answer.paused' ||
    step.message.type === 'answer.complete')) return <div className="experiment-step-static">{label}</div>;
  return (
    <Disclosure label={label}>
      {() => <>
        {step.kind === 'input' ? <Json value={step.event} /> : <MessageDetail message={step.message} />}
        {result && <OperationDetail result={result} steps={steps} index={index} />}
      </>}
    </Disclosure>
  );
}

const stepMatches: Record<Exclude<Filter, 'all'>, (step: ExperimentStep) => boolean> = {
  snapshots: step => step.kind === 'stream' && step.message.type === 'program.snapshot',
  inputs: step => step.kind === 'input',
  diagnostics: step => step.result?.diagnostic !== undefined ||
    (step.kind === 'stream' && (step.message.type === 'diagnostic' || step.message.type === 'answer.error')),
  recovery: step => (step.result?.visualRecoveryCount ?? 0) > 0 ||
    (step.kind === 'stream' && (step.message.type === 'repair.records' || step.message.type === 'repair.status')),
  deltas: step => step.kind === 'stream' && step.message.type === 'model.delta',
};

function Timeline({ steps }: { steps: readonly ExperimentStep[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    if (filter === 'all') return null;
    const matches = stepMatches[filter];
    const indices: number[] = [];
    steps.forEach((step, index) => { if (matches(step)) indices.push(index); });
    return indices;
  }, [steps, filter]);
  const first = page * pageSize;
  const count = filtered?.length ?? steps.length;
  return (
    <>
      <label className="experiment-filter">
        <span>筛选步骤</span>
        <select value={filter} onChange={event => {
          setFilter(event.currentTarget.value as Filter);
          setPage(0);
        }}>
          {Object.entries(filters).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
      {count > 0 ? (
        <ol className="experiment-timeline" aria-label="运行时序" role="list">
          {Array.from({ length: Math.min(pageSize, count - first) }, (_, offset) => {
            const index = filtered ? filtered[first + offset] : first + offset;
            return <li key={index}><StepRow index={index} steps={steps} /></li>;
          })}
        </ol>
      ) : <p className="experiment-muted">暂无匹配的步骤。</p>}
      <Pager page={page} count={count} setPage={setPage} />
    </>
  );
}

function Downloads({ record }: { record: ExperimentRecord }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const warning = useId();
  const replayUnavailable = record.phase === 'running' || record.truncated;
  const showConfirmation = confirm && !replayUnavailable;

  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus({ preventScroll: true });
  }, [confirm]);

  function closeConfirmation() {
    setConfirm(false);
    opener.current?.focus({ preventScroll: true });
  }

  function exportFile(kind: 'summary' | 'replay') {
    setError(undefined);
    if (kind === 'replay') closeConfirmation();
    try {
      const json = kind === 'summary' ? serializeSummary(record) : serializeReplay(record);
      // 文件名也保持通用，避免携带回答标识。
      saveJson(`iui-experiment-${kind}.json`, json);
    } catch {
      setError(kind === 'summary' ? '无法下载脱敏摘要，请重试。' : '无法下载本地回放。请确认记录完整且文件未超限。');
    }
  }

  return (
    <div className="experiment-downloads">
      <div className="experiment-download-actions">
        <button type="button" className="experiment-export-summary" onClick={() => exportFile('summary')}>
          <FileDown size={16} aria-hidden="true" />导出脱敏摘要
        </button>
        <button type="button" ref={opener} disabled={replayUnavailable} aria-expanded={showConfirmation}
          onClick={() => { setError(undefined); setConfirm(true); }}>
          <Archive size={16} aria-hidden="true" />导出本地回放
        </button>
      </div>
      {record.phase === 'running' && !record.truncated && <p className="experiment-muted">生成结束后可导出本地回放。</p>}
      {showConfirmation && (
        <div className="experiment-confirm" role="group" aria-label="本地回放导出确认" aria-describedby={warning}>
          <p id={warning} className="experiment-confirm-warning">
            <ShieldAlert size={18} aria-hidden="true" />
            <span>回放文件可能包含模型原文、程序、状态值和操作输入。请妥善保管，勿公开分享。</span>
          </p>
          <div className="experiment-download-actions">
            <button type="button" ref={cancel} onClick={closeConfirmation}>取消导出</button>
            <button type="button" className="experiment-confirm-save" onClick={() => exportFile('replay')}>确认导出</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="experiment-alert">{error}</p>}
    </div>
  );
}

const InspectorBody = memo(function InspectorBody({ record, readOnly }: { record: ExperimentRecord; readOnly: boolean }) {
  const heading = useId();
  const summary = useMemo(() => summarizeExperiment(record), [record]);
  const diagnosticCount = Object.values(summary.diagnostics).reduce((total, count) => total + count, 0);
  return (
    <section aria-labelledby={heading} className="experiment-inspector">
      <header className="experiment-heading">
        <h3 id={heading}>运行记录</h3>
        <span className="experiment-phase" data-phase={record.phase}>{phases[record.phase]}</span>
      </header>
      {record.truncated && <p className="experiment-alert" role="status">记录达到上限，详情可能不完整，无法导出本地回放。</p>}
      <Timing summary={summary} hasSteps={record.steps.length > 0} />
      <Usage summary={summary} />
      <section className="experiment-record-facts">
        <h4>版本与操作</h4>
        <Facts entries={[
          ['来源', record.mode === 'mock' ? '离线模拟' : '真实模式'],
          ['输出协议', protocols[record.protocol]],
          ['消息版本', summary.schemaVersion ?? '尚未收到'],
          ['程序版本', summary.version > 0 ? `V${summary.version}` : '尚未提交'],
          ['状态版本', summary.stateRevision],
          ['外观恢复', `${summary.visualRecoveryCount} 项`],
          ['程序快照', operationCounts(summary.programs)],
          ['本地操作', operationCounts(summary.inputs)],
          ['诊断记录', `${diagnosticCount} 条`],
        ]} />
      </section>
      <Disclosure label={<span className="experiment-disclosure-pair">运行时序 <span className="experiment-muted">{record.steps.length} 步</span></span>}>
        {() => <Timeline steps={record.steps} />}
      </Disclosure>
      {!readOnly && <Downloads record={record} />}
    </section>
  );
});

export function ExperimentInspector({ record, readOnly = false }: { record: ExperimentRecord; readOnly?: boolean }) {
  return <InspectorBody key={record.answerId} record={record} readOnly={readOnly} />;
}
