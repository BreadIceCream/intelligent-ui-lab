import { utf8ByteLength, type StateValue, type StreamMessage, type UIEvent } from '@iui/protocol';
import type { RuntimeResult, RuntimeSnapshot } from '@iui/runtime';
import { isProgramPublication } from '../stream/repair-publications';
import { cacheExperimentSummary, ExperimentStatistics } from './summary';
import {
  experimentFormat, maxExperimentBytes, maxExperimentOperations, maxExperimentSteps,
  type ExperimentMeta, type ExperimentPhase, type ExperimentRecord, type ExperimentStep, type OperationResult,
} from './types';

export { serializeSummary, summarizeExperiment } from './summary';

type Operation = Readonly<{ result: RuntimeResult; snapshot: RuntimeSnapshot; durationMs: number; preserveVisible?: true }>;
type State = Readonly<Record<string, StateValue>>;
const encoder = new TextEncoder();

function ms(value: number): number {
  return Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : 0;
}

// JS 求值能区分 -0，回放文件用 JSON 的负零字面值保留它。
function encode(value: unknown): string {
  if (Object.is(value, -0)) return '-0';
  if (Array.isArray(value)) return `[${value.map(encode).join(',')}]`;
  if (value && typeof value === 'object') {
    const fields = Object.entries(value).filter(([, entry]) => entry !== undefined);
    return `{${fields.map(([key, entry]) => `${JSON.stringify(key)}:${encode(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function freeze<Data>(value: Data): Data {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

function sameValue(before: StateValue, after: StateValue): boolean {
  if (Object.is(before, after)) return true;
  if (typeof before !== 'object' || typeof after !== 'object') return false;
  if (Array.isArray(before)) {
    return Array.isArray(after) && before.length === after.length && before.every((item, index) => sameValue(item, after[index]));
  }
  if (Array.isArray(after)) return false;
  const keys = Object.keys(before);
  return keys.length === Object.keys(after).length && keys.every(key => Object.hasOwn(after, key) && sameValue(before[key], after[key]));
}

export function stateDifference(before: State, after: State): Pick<OperationResult, 'changes' | 'removed'> {
  const changes: Record<string, StateValue> = Object.create(null);
  const removed: string[] = [];
  for (const [key, value] of Object.entries(after)) {
    if (!Object.hasOwn(before, key) || !sameValue(before[key], value)) changes[key] = value;
  }
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key)) removed.push(key);
  }
  return { changes, removed };
}

function envelope(meta: ExperimentMeta, phase: ExperimentPhase, elapsedMs: number, truncated: boolean): ExperimentRecord {
  const { answerId, mode, protocol } = meta;
  return { format: experimentFormat, answerId, mode, protocol, phase, elapsedMs, truncated, steps: [] };
}

function isOperation(step: ExperimentStep): boolean {
  return step.kind === 'input' || isProgramPublication(step.message);
}

export class ExperimentJournal {
  private readonly meta: ExperimentMeta;
  private readonly startedAt = performance.now();
  private readonly steps: ExperimentStep[] = [];
  private readonly statistics = new ExperimentStatistics();
  private readonly listeners = new Set<() => void>();
  private publishedSteps: readonly ExperimentStep[] = Object.freeze([]);
  private state: State = Object.create(null);
  private record?: ExperimentRecord;
  private phase: ExperimentPhase = 'running';
  private lastAtMs = 0;
  private finishedAtMs?: number;
  private notificationPending = false;
  private truncated = false;
  private bytes: number;
  private operations = 0;

  constructor({ answerId, mode, protocol }: ExperimentMeta) {
    this.meta = { answerId, mode, protocol };
    // 为最长终态、时间与其他固定字段预留文件空间。
    this.bytes = encoder.encode(encode(envelope(this.meta, 'interrupted', Number.MAX_SAFE_INTEGER, false))).byteLength;
  }

  getSnapshot = (): ExperimentRecord => {
    if (!this.record) {
      const header = envelope(this.meta, this.phase, this.finishedAtMs ?? this.lastAtMs, this.truncated);
      if (this.publishedSteps.length !== this.steps.length) this.publishedSteps = Object.freeze(this.steps.slice());
      this.record = Object.freeze({ ...header, steps: this.publishedSteps });
      cacheExperimentSummary(this.record, this.statistics);
    }
    return this.record;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  stream(message: StreamMessage, operation?: Operation): void {
    // 临时展示不会占用时间线、记录容量或操作计数。
    if (message.type === 'markdown.delta' || message.type === 'model.lookup.start' ||
        this.phase !== 'running' || message.answerId !== this.meta.answerId) return;
    const atMs = this.time();
    const publication = isProgramPublication(message);
    if (publication && !operation) {
      this.truncated = true;
      this.invalidate();
      return;
    }
    const result = publication && operation ? this.result(operation) : undefined;
    this.append({ kind: 'stream', atMs, message, ...(result && { result }) });
  }

  input(event: UIEvent, version: number, operation: Operation): void {
    this.append({ kind: 'input', atMs: this.time(), version, event, result: this.result(operation) });
  }

  finish(phase: ExperimentPhase): void {
    if (this.phase !== 'running' || phase === 'running') return;
    this.phase = phase;
    this.finishedAtMs = this.time();
    this.invalidate();
  }

  private time(): number {
    this.lastAtMs = Math.max(this.lastAtMs, ms(performance.now() - this.startedAt));
    return this.lastAtMs;
  }

  private result({ result, snapshot, durationMs, preserveVisible }: Operation): OperationResult {
    const { status } = result;
    const { state, stateRevision, eventCount, visualRecoveries, visualRecoveryCount } = snapshot;
    const committed = !this.truncated && status === 'committed';
    const difference = committed ? stateDifference(this.state, state) : { changes: {}, removed: [] };
    if (committed) this.state = state;
    return {
      status, durationMs: ms(durationMs), stateRevision, eventCount, ...difference,
      ...(status === 'rejected' && { diagnostic: result.diagnostic.phase }),
      ...(preserveVisible && { preserveVisible }), visualRecoveryCount, visualRecoveries,
    };
  }

  private append(step: ExperimentStep): void {
    this.statistics.observe(step);
    if (!this.truncated) {
      if (isOperation(step)) this.operations++;
      if (this.steps.length >= maxExperimentSteps || this.operations > maxExperimentOperations) {
        this.truncated = true;
      } else {
        try {
          // 原文帧仅含字符串和非负整数，直接复制并冻结两层即可。
          // 程序和输入可能携带负零或嵌套状态，仍需按完整格式隔离。
          const delta = step.kind === 'stream' && step.message.type === 'model.delta'
            ? Object.freeze({ kind: step.kind, atMs: step.atMs, message: Object.freeze({ ...step.message }) })
            : undefined;
          const data = delta ? JSON.stringify(delta) : encode(step);
          const bytes = utf8ByteLength(data) + (this.steps.length > 0 ? 1 : 0);
          if (this.bytes + bytes > maxExperimentBytes) this.truncated = true;
          else {
            this.steps.push(delta ?? freeze(JSON.parse(data) as ExperimentStep));
            this.bytes += bytes;
          }
        } catch {
          this.truncated = true;
        }
      }
    }
    this.invalidate();
  }

  private invalidate(): void {
    this.record = undefined;
    if (this.notificationPending || this.listeners.size === 0) return;
    this.notificationPending = true;
    const notify = () => {
      this.notificationPending = false;
      for (const listener of [...this.listeners]) {
        if (!this.listeners.has(listener)) continue;
        try { listener(); } catch { /* 检查器订阅失败不能中断回答。 */ }
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(notify);
    else setTimeout(notify, 16);
  }
}

export function serializeReplay(record: ExperimentRecord): string {
  if (record.phase === 'running') throw new Error('请在本轮生成结束后保存本地回放。');
  if (record.truncated) throw new Error('本轮记录已截断，无法保存完整回放。');
  if (record.steps.length > maxExperimentSteps || record.steps.filter(isOperation).length > maxExperimentOperations) {
    throw new Error('本地回放超过记录上限。');
  }
  const data = encode({ ...envelope(record, record.phase, record.elapsedMs, record.truncated), steps: record.steps });
  if (encoder.encode(data).byteLength > maxExperimentBytes) throw new Error('本地回放超过文件大小上限。');
  return data;
}
