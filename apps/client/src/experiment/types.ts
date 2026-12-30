import type { ModelProtocol, StateValue, StreamMessage, UIEvent } from '@iui/protocol';
import type { RuntimeDiagnostic, RuntimeResult, VisualRecovery } from '@iui/runtime';

export const experimentFormat = 'iui-experiment-v1';
export const maxExperimentBytes = 8 * 1024 * 1024;
export const maxExperimentSteps = 24_000;
export const maxExperimentOperations = 1_024;

export type ExperimentPhase = 'running' | 'complete' | 'partial' | 'cancelled' | 'interrupted' | 'failed';
export type ExperimentMeta = {
  answerId: string;
  mode: 'mock' | 'live';
  protocol: ModelProtocol;
};

export type OperationResult = {
  status: RuntimeResult['status'];
  durationMs: number;
  stateRevision: number;
  eventCount: number;
  // 只保留相对于上次提交的变化。被拒绝的操作不改变状态。
  changes: Record<string, StateValue>;
  removed: string[];
  diagnostic?: RuntimeDiagnostic['phase'];
  preserveVisible?: true;
  visualRecoveryCount: number;
  visualRecoveries: readonly VisualRecovery[];
};

export type RecordedStreamMessage = Exclude<StreamMessage, { type: 'markdown.delta' | 'model.lookup.start' }>;

export type ExperimentStep =
  | { kind: 'stream'; atMs: number; message: RecordedStreamMessage; result?: OperationResult }
  | { kind: 'input'; atMs: number; version: number; event: UIEvent; result: OperationResult };

export type ExperimentRecord = ExperimentMeta & {
  format: typeof experimentFormat;
  phase: ExperimentPhase;
  elapsedMs: number;
  truncated: boolean;
  steps: readonly ExperimentStep[];
};
