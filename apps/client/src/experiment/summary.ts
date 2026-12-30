import type { AnswerUsage, ModelLookup, RepairReason, RepairStatus } from '@iui/protocol';
import { isProgramPublication } from '../stream/repair-publications';
import { maxExperimentOperations, type ExperimentMeta, type ExperimentRecord, type ExperimentStep } from './types';

type Usage = Readonly<AnswerUsage>;
type Totals = Readonly<{ committed: number; ignored: number; rejected: number }>;
type DiagnosticTotals = Readonly<{
  stream: number; program: number; state: number; event: number; evaluation: number; output: number; tree: number;
}>;
type RepairBatch = Readonly<Partial<Usage> & { status: RepairStatus | 'applied'; count: number; elapsedMs?: number }>;
type SummaryContext = Pick<ExperimentMeta, 'mode' | 'protocol'> & Pick<ExperimentRecord, 'phase' | 'elapsedMs' | 'truncated'>;

export type ExperimentSummary = Readonly<SummaryContext & {
  schemaVersion: 1;
  firstCommitMs: number | null;
  version: number;
  stateRevision: number;
  eventCount: number;
  programs: Totals;
  inputs: Totals;
  diagnostics: DiagnosticTotals;
  visualRecoveryCount: number;
  mainUsage: Usage | null;
  lookupBatches: readonly ModelLookup[];
  repairBatches: readonly RepairBatch[];
  repairBatchesTruncated: boolean;
  repairElapsedMs: number | null;
  repairWaitMs: number | null;
  repairDecisions: Readonly<Partial<Record<RepairReason, number>>>;
  totalUsage: Usage | null;
}>;

const summaries = new WeakMap<ExperimentRecord, ExperimentSummary>();

function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function completedRepairDuration(batches: readonly { status: string; elapsedMs?: number }[]): number | null {
  if (!batches.length) return null;
  let total = 0;
  for (const { status, elapsedMs } of batches) {
    if (status === 'pending' || !counter(elapsedMs)) return null;
    total += elapsedMs;
  }
  return counter(total) ? total : null;
}

export function isRepairWaitConsistent(waitMs: number, requests: number, completedMs: number | null): boolean {
  return requests > 0 && (completedMs === null || waitMs <= completedMs);
}

function readUsage(value: unknown): Usage | null {
  if (!value || typeof value !== 'object' || !('inputTokens' in value) || !('outputTokens' in value)) return null;
  const { inputTokens, outputTokens } = value;
  return counter(inputTokens) && counter(outputTokens) ? Object.freeze({ inputTokens, outputTokens }) : null;
}

function sumUsage(batches: readonly (Partial<Usage> | null | undefined)[]): Usage | null {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const batch of batches) {
    if (!counter(batch?.inputTokens) || !counter(batch.outputTokens)) return null;
    inputTokens += batch.inputTokens;
    outputTokens += batch.outputTokens;
  }
  return readUsage({ inputTokens, outputTokens });
}

export class ExperimentStatistics {
  private firstCommitMs: number | null = null;
  private version = 0;
  private stateRevision = 0;
  private eventCount = 0;
  private visualRecoveryCount = 0;
  private mainUsage: Usage | null = null;
  private repairWaitMs: number | null = null;
  private readonly programs = { committed: 0, ignored: 0, rejected: 0 };
  private readonly inputs = { committed: 0, ignored: 0, rejected: 0 };
  private readonly diagnostics = { stream: 0, program: 0, state: 0, event: 0, evaluation: 0, output: 0, tree: 0 };
  private readonly lookups: ModelLookup[] = [];
  private readonly repairs: Array<RepairBatch & { candidateVersion?: number }> = [];
  private readonly repairDecisions: Partial<Record<RepairReason, number>> = {};
  private repairLimitReached = false;

  observe(step: ExperimentStep): void {
    if (step.result) {
      const { status, diagnostic, stateRevision, eventCount, visualRecoveryCount } = step.result;
      const operations = step.kind === 'input' ? this.inputs : this.programs;
      operations[status]++;
      if (diagnostic !== undefined) this.diagnostics[diagnostic]++;
      this.stateRevision = stateRevision;
      this.eventCount = eventCount;
      this.visualRecoveryCount = visualRecoveryCount;
    }
    if (step.kind === 'input') return;

    const { message } = step;
    if (message.type === 'diagnostic') this.diagnostics.stream++;
    if (message.type === 'repair.decision') {
      this.repairDecisions[message.reason] = (this.repairDecisions[message.reason] ?? 0) + 1;
    }
    if (message.type === 'model.lookup') {
      const { components, elapsedMs } = message;
      const usage = readUsage(message.usage);
      this.lookups.push(Object.freeze({ components: Object.freeze([...components]), elapsedMs, ...(usage && { usage }) }));
    }
    if (message.type === 'answer.complete' || message.type === 'answer.error') {
      this.mainUsage = readUsage(message.usage);
      this.repairWaitMs = message.repairWaitMs ?? null;
    }
    if (message.type === 'repair.status') {
      const { count, status, elapsedMs, inputTokens, outputTokens } = message;
      const last = this.repairs.at(-1);
      if (this.repairLimitReached) return;
      if (status === 'pending' && last?.status !== 'pending') {
        if (this.repairs.length < maxExperimentOperations) this.repairs.push({ status, count });
        else this.repairLimitReached = true;
      } else if (last?.status === 'pending' && status !== 'pending') {
        this.repairs[this.repairs.length - 1] = { status, count, elapsedMs, inputTokens, outputTokens };
      }
    }
    if (isProgramPublication(message) && step.result) {
      const { version } = message.program;
      const last = this.repairs.at(-1);
      if (message.type === 'program.snapshot' && !this.repairLimitReached && last?.status === 'candidate') {
        this.repairs[this.repairs.length - 1] = {
          ...last, candidateVersion: version, status: step.result.status === 'committed' ? 'applied' : 'rejected',
        };
      }
      if (step.result.status === 'committed') {
        this.firstCommitMs ??= step.atMs;
        this.version = version;
        if (message.type === 'program.snapshot') {
          for (const [index, batch] of this.repairs.entries()) {
            if (batch.status === 'rejected' && batch.candidateVersion !== undefined && version >= batch.candidateVersion) {
              this.repairs[index] = { ...batch, status: 'applied' };
            }
          }
        }
      }
    }
  }

  snapshot({ mode, protocol, phase, elapsedMs, truncated }: SummaryContext): ExperimentSummary {
    const mainUsage = mode === 'live' ? this.mainUsage : null;
    const lookupBatches = Object.freeze(mode === 'live' ? this.lookups.slice() : []);
    const repairBatches = this.repairs.map(({ status, count, elapsedMs, inputTokens, outputTokens }) => Object.freeze({
      status, count,
      ...(elapsedMs === undefined ? {} : { elapsedMs }),
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
    }));
    const totalUsage = phase !== 'running' && mainUsage !== null && !this.repairLimitReached
      ? sumUsage([...lookupBatches.map(batch => batch.usage), mainUsage, ...repairBatches])
      : null;

    return Object.freeze({
      mode, protocol, schemaVersion: 1, phase, elapsedMs, truncated,
      firstCommitMs: this.firstCommitMs, version: this.version, stateRevision: this.stateRevision, eventCount: this.eventCount,
      programs: Object.freeze({ ...this.programs }), inputs: Object.freeze({ ...this.inputs }),
      diagnostics: Object.freeze({ ...this.diagnostics }), visualRecoveryCount: this.visualRecoveryCount,
      repairElapsedMs: mode === 'live' && !this.repairLimitReached ? completedRepairDuration(repairBatches) : null,
      repairWaitMs: mode === 'live' ? this.repairWaitMs : null,
      repairBatchesTruncated: this.repairLimitReached,
      mainUsage, lookupBatches, repairBatches: Object.freeze(repairBatches),
      repairDecisions: Object.freeze({ ...this.repairDecisions }), totalUsage,
    });
  }
}

export function cacheExperimentSummary(record: ExperimentRecord, statistics: ExperimentStatistics): void {
  summaries.set(record, statistics.snapshot(record));
}

export function summarizeExperiment(record: ExperimentRecord): ExperimentSummary {
  const cached = summaries.get(record);
  if (cached) return cached;
  const statistics = new ExperimentStatistics();
  for (const step of record.steps) statistics.observe(step);
  return statistics.snapshot(record);
}

export function serializeSummary(record: ExperimentRecord): string {
  return JSON.stringify({ format: 'iui-experiment-summary-v1', ...summarizeExperiment(record) }, null, 2);
}
