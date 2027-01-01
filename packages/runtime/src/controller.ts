import { validateProgram, type Diagnostic, type ProgramSnapshot, type StateValue, isStateValue, sameStateKind, type UIEvent, type UINode } from '@iui/protocol';
import { readControlEvent, resolveControlEvent, type EventInput } from './control-events';
import type { ExecutionEngine, OutputValues, Values } from './engine';
import { evaluateActionWrite, prepareStateWrite, stateBudgetError, type WriteDiagnostic } from './event-writes';
import { materialize, type MaterializedTree, type VisualRecovery } from './materialize';
import type { DynamicBinding } from './render-program';
import { preservesVisible } from './preserve-visible';
import { probeRepairInteractions, repairProbeBudget, type RepairProbeObservation } from './repair-interactions';
import { reuseTree, sameData } from './reuse-tree';

export type RuntimeDiagnostic = Readonly<Diagnostic & {
  answerId: string;
  version: number | null;
  phase: 'program' | 'state' | 'event' | 'evaluation' | 'output' | 'tree';
  stateId?: string;
}>;

export type RuntimeSnapshot = Readonly<{
  answerId: string;
  version: number;
  stateRevision: number;
  eventCount: number;
  lastEvent: UIEvent | null;
  state: Readonly<Values>;
  outputs: Readonly<OutputValues>;
  program: ProgramSnapshot | null;
  tree: UINode | null;
  diagnostic: RuntimeDiagnostic | null;
  repairObservations?: readonly RepairProbeObservation[];
  visualRecoveries: readonly VisualRecovery[];
  visualRecoveryCount: number;
}>;

export type RuntimeResult =
  | { status: 'committed' }
  | { status: 'ignored' }
  | { status: 'rejected'; diagnostic: RuntimeDiagnostic };

export type RuntimeOptions = Readonly<{
  recoverAppearance?: boolean;
  /** 在写队列内观察实际处理的交互，避免后续快照覆盖本次操作的状态。 */
  onInteraction?: (event: UIEvent, version: number, result: RuntimeResult, snapshot: RuntimeSnapshot, durationMs: number) => void;
}>;

type EventAction = NonNullable<ProgramSnapshot['bindings'][number]['action']>;
type CandidateTree = MaterializedTree & { eventSerial: number };

function ownValue(input: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

function readEnvelope(input: unknown) {
  if (typeof input === 'object' && input !== null) {
    try {
      const version = ownValue(input, 'version');
      if (typeof version === 'number' && Number.isSafeInteger(version) && version > 0) {
        return { version, schemaVersion: ownValue(input, 'schemaVersion'), answerId: ownValue(input, 'answerId') };
      }
    } catch {
      // 由完整校验报告无法读取的输入。
    }
  }
  return { version: null };
}

function freezeData<Data>(data: Data): Data {
  if (typeof data === 'object' && data !== null && !Object.isFrozen(data)) {
    for (const value of Object.values(data)) freezeData(value);
    Object.freeze(data);
  }
  return data;
}

function emptySnapshot(answerId: string): RuntimeSnapshot {
  return freezeData({
    answerId, version: 0, stateRevision: 0, eventCount: 0, lastEvent: null,
    state: {}, outputs: {}, program: null, tree: null, diagnostic: null,
    visualRecoveries: [], visualRecoveryCount: 0,
  });
}

function mergeState(initial: Readonly<Values>, current: Readonly<Values>) {
  const state: Values = Object.create(null);
  for (const [id, initialValue] of Object.entries(initial)) {
    if (!Object.hasOwn(current, id)) {
      state[id] = initialValue;
      continue;
    }

    const retained = current[id];
    if (!sameStateKind(retained, initialValue)) return { ok: false, stateId: id } as const;
    state[id] = retained;
  }
  return { ok: true, state } as const;
}

export class RuntimeController {
  private snapshot: RuntimeSnapshot;
  private readonly recoverAppearance: boolean;
  private readonly onInteraction: RuntimeOptions['onInteraction'];
  private disposed = false;
  private writeTail = Promise.resolve();
  private dynamicBindings = new Map<string, DynamicBinding>();
  private eventSerial = 0;
  private readonly listeners = new Set<() => void>();
  private readonly cancellations = new Set<() => void>();

  constructor(readonly answerId: string, private readonly engine: ExecutionEngine, options: RuntimeOptions = {}) {
    this.snapshot = emptySnapshot(answerId);
    this.recoverAppearance = options.recoverAppearance ?? false;
    this.onInteraction = options.onInteraction;
  }

  getSnapshot = (): RuntimeSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  async apply(input: unknown, signal?: AbortSignal, options?: { preserveVisible?: boolean }): Promise<RuntimeResult> {
    if (this.disposed || signal?.aborted) return { status: 'ignored' };
    const preserveVisible = options?.preserveVisible === true;

    const envelope = readEnvelope(input);
    if (envelope.schemaVersion === 2 && envelope.version !== null && typeof envelope.answerId === 'string') {
      if (envelope.answerId !== this.answerId) return this.rejectAnswer(envelope.version);
      if (envelope.version <= this.snapshot.version) return { status: 'ignored' };
    }

    const validated = validateProgram(input);
    if (!validated.ok) return this.reject('program', envelope.version, validated.error);
    const { program } = validated;
    if (program.answerId !== this.answerId) return this.rejectAnswer(program.version);
    const probeBudget = preserveVisible ? repairProbeBudget() : undefined;

    for (;;) {
      // 用户输入先于候选发布。期间发生的写入会使试算基线失效。
      const writes = this.writeTail;
      await writes;
      if (this.disposed || signal?.aborted || program.version <= this.snapshot.version) return { status: 'ignored' };
      if (this.writeTail !== writes) continue;

      const baseline = this.snapshot;
      const merged = mergeState(program.states, baseline.state);
      if (!merged.ok) {
        return this.reject('state', program.version, {
          path: `$.states[${JSON.stringify(merged.stateId)}]`,
          stateId: merged.stateId,
          message: '已存在的状态不能更改类型',
        });
      }

      const active = () => !this.disposed && !signal?.aborted &&
        this.writeTail === writes && this.isCurrent(baseline) && program.version > this.snapshot.version;
      const trial = await this.runEvaluation(() => this.materialize(program, merged.state, active), signal);
      if (this.disposed || signal?.aborted || program.version <= this.snapshot.version || trial === undefined) return { status: 'ignored' };
      if (this.writeTail !== writes || !this.isCurrent(baseline)) continue;
      if (!trial.ok) return this.reject(trial.phase, program.version, trial.diagnostic);
      const published = preserveVisible && baseline.program && baseline.tree ? {
        program: baseline.program, tree: baseline.tree, dynamicBindings: this.dynamicBindings,
      } : null;
      if (published) {
        if (!Object.entries(published.program.states).every(([id, initial]) =>
          Object.hasOwn(program.states, id) && sameData(initial, program.states[id]))) {
          return this.reject('state', program.version, { path: '$.states', message: '修复改变了已有状态声明' });
        }
        if (!preservesVisible(published, { program, tree: trial.tree, dynamicBindings: trial.bindings })) {
          return this.reject('tree', program.version, { path: '$.root', message: '修复改变了已显示的内容或交互绑定' });
        }
      }

      let repairObservations: readonly RepairProbeObservation[] | undefined;
      if (probeBudget) {
        const probe = await this.runEvaluation(() => probeRepairInteractions(
          this.engine, program, merged.state, trial, published, this.recoverAppearance, active, probeBudget,
        ), signal);
        if (this.disposed || signal?.aborted || program.version <= this.snapshot.version) return { status: 'ignored' };
        if (!active()) continue;
        if (!probe) return { status: 'ignored' };
        if (!probe.ok) return this.reject(probe.phase, program.version, probe.diagnostic);
        repairObservations = probe.observations;
      }

      return this.commit(program, merged.state, baseline.stateRevision, trial, undefined, repairObservations);
    }
  }

  setState(stateId: string, value: StateValue): Promise<RuntimeResult> {
    if (this.disposed) return Promise.resolve({ status: 'ignored' });
    // 入队前固定输入，避免外部在异步求值期间更改对象。
    const copy = isStateValue(value) ? structuredClone(value) : undefined;
    return this.enqueueWrite(() => this.writeState(stateId, copy));
  }

  dispatch(event: UIEvent, version: number): Promise<RuntimeResult> {
    if (this.disposed || version !== this.snapshot.version || this.snapshot.program === null) {
      return Promise.resolve({ status: 'ignored' });
    }

    const input = readControlEvent(event);
    const observe = this.onInteraction;
    if (!observe || !input.ok) return this.enqueueWrite(() => this.writeEvent(input, version));
    const started = performance.now();
    return this.enqueueWrite(async () => {
      const result = await this.writeEvent(input, version);
      if (!this.disposed && result.status !== 'ignored') {
        try {
          observe(input.event, version, result, this.snapshot, performance.now() - started);
        } catch {
          // 观测器不参与事务，不能改变操作结果或阻塞下一次事件。
        }
      }
      return result;
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.snapshot = emptySnapshot(this.answerId);
    this.dynamicBindings.clear();
    for (const cancel of this.cancellations) cancel();
    this.cancellations.clear();
    this.engine.dispose();
  }

  private enqueueWrite(write: () => Promise<RuntimeResult>): Promise<RuntimeResult> {
    const operation = this.writeTail.then(write);
    this.writeTail = operation.then(() => {}, () => {});
    return operation;
  }

  private async writeEvent(input: EventInput, version: number): Promise<RuntimeResult> {
    const baseline = this.snapshot;
    const { program, tree } = baseline;
    if (this.disposed || version !== baseline.version || program === null || tree === null) {
      return { status: 'ignored' };
    }
    if (!input.ok) return this.reject('event', version, input.diagnostic);

    const { event } = input;
    const dynamic = this.dynamicBindings.get(event.nodeId);
    const write = resolveControlEvent(program, tree, event, dynamic);
    if (!write.ok) return this.reject('event', version, write.diagnostic);
    const { action, state, value } = write.binding;
    if (action !== undefined) return this.writeAction(baseline, action, state, event, dynamic?.nodeId);
    return this.writeState(state, event.type === 'click' ? value : event.value, event);
  }

  private async writeAction(baseline: RuntimeSnapshot, action: EventAction, stateId: string, event: UIEvent, target?: string): Promise<RuntimeResult> {
    const { state, version } = baseline;
    const result = await this.runEvaluation(() => evaluateActionWrite(this.engine, state, action, stateId, event, target));
    if (this.disposed || !this.isCurrent(baseline) || result === undefined) return { status: 'ignored' };
    if (!result.ok) return this.reject(result.phase, version, result.diagnostic);
    return this.commitWrite(baseline, result.nextState, stateId, event);
  }

  private async writeState(stateId: string, value: StateValue | undefined, event?: UIEvent): Promise<RuntimeResult> {
    if (this.disposed) return { status: 'ignored' };
    const baseline = this.snapshot;
    const { program, version, state } = baseline;
    if (program === null || typeof stateId !== 'string') {
      return this.reject('state', program?.version ?? null, { path: '$.states', message: '状态未声明' });
    }
    const result = prepareStateWrite(state, stateId, value);
    if (!result.ok) return this.reject(result.phase, version, result.diagnostic);
    return this.commitWrite(baseline, result.nextState, stateId, event);
  }

  private async commitWrite(baseline: RuntimeSnapshot, nextState: Values, stateId: string, event?: UIEvent): Promise<RuntimeResult> {
    const { program, version, stateRevision } = baseline;
    if (program === null) return { status: 'ignored' };
    const budgetError = stateBudgetError(nextState, stateId);
    if (budgetError) return this.reject('state', version, budgetError);
    const trial = await this.runEvaluation(() => this.materialize(program, nextState));
    if (this.disposed || !this.isCurrent(baseline) || trial === undefined) return { status: 'ignored' };
    if (!trial.ok) {
      const diagnostic = { ...trial.diagnostic, stateId };
      if (event !== undefined && diagnostic.nodeId === undefined) diagnostic.nodeId = event.nodeId;
      return this.reject(trial.phase, version, diagnostic);
    }

    return this.commit(program, nextState, stateRevision + 1, trial, event);
  }

  private isCurrent(baseline: RuntimeSnapshot): boolean {
    return baseline.version === this.snapshot.version && baseline.stateRevision === this.snapshot.stateRevision;
  }

  private async materialize(program: ProgramSnapshot, state: Readonly<Values>, active?: () => boolean) {
    let eventSerial = this.eventSerial;
    const trial = await materialize(this.engine, program, state, this.dynamicBindings,
      () => 'dynamic_' + ++eventSerial, this.recoverAppearance, active && { active });
    return trial.ok ? { ...trial, eventSerial } : trial;
  }

  private async runEvaluation<Result>(evaluate: () => Promise<Result>, signal?: AbortSignal): Promise<Result | undefined> {
    let cancel = () => {};
    const cancellation = new Promise<undefined>((resolve) => {
      cancel = () => resolve(undefined);
      this.cancellations.add(cancel);
    });

    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return await Promise.race([evaluate(), cancellation]);
    } finally {
      signal?.removeEventListener('abort', cancel);
      this.cancellations.delete(cancel);
    }
  }

  private commit(
    program: ProgramSnapshot,
    state: Values,
    stateRevision: number,
    { outputs, tree, bindings, visualRecoveries, visualRecoveryCount, eventSerial }: CandidateTree,
    event?: UIEvent,
    repairObservations?: readonly RepairProbeObservation[],
  ): RuntimeResult {
    const { eventCount, lastEvent, version } = this.snapshot;
    const observations = repairObservations ?? (program.version === version ? this.snapshot.repairObservations : undefined);
    this.dynamicBindings = bindings;
    this.eventSerial = eventSerial;
    this.publish(freezeData({
      answerId: this.answerId, version: program.version, stateRevision,
      eventCount: event === undefined ? eventCount : eventCount + 1, lastEvent: event ?? lastEvent,
      state, outputs, program, tree: reuseTree(this.snapshot.tree, tree), diagnostic: null,
      visualRecoveries, visualRecoveryCount,
      ...(observations?.length ? { repairObservations: observations } : {}),
    }));
    return { status: 'committed' };
  }

  private rejectAnswer(version: number): RuntimeResult {
    return this.reject('program', version, { path: '$.answerId', message: '程序不属于当前回答' });
  }

  private reject(phase: RuntimeDiagnostic['phase'], version: number | null, error: WriteDiagnostic): RuntimeResult {
    const diagnostic = Object.freeze({ ...error, answerId: this.answerId, version, phase });
    this.publish(Object.freeze({ ...this.snapshot, diagnostic }));
    return { status: 'rejected', diagnostic };
  }

  private publish(snapshot: RuntimeSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      try {
        listener();
      } catch {
        // 一个订阅者的异常不影响已提交状态或其他订阅者。
      }
    }
  }
}
