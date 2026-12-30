import {
  applyRepairRecords, componentMetadata, isAnswerId, isReservedStateName, isStateValue, maxModelSourceBytes, Utf8ByteCounter,
  modelProtocols, parseStreamMessage, sameStateKind,
  type ProgramSnapshot, type RepairRecord, type StateValue, type UIEvent, type UINode,
} from '@iui/protocol';
import { readControlEvent, type RuntimeController, type RuntimeSnapshot, type VisualRecovery } from '@iui/runtime';
import { AnswerStreamStart } from '../stream/answer-stream-start';
import { RepairDecisions } from '../stream/repair-decisions';
import { hasVisibleAnswer, isAnswerTerminal, isProgramPublication, RepairPublications, sameRepairRecord } from '../stream/repair-publications';
import { stateDifference } from './journal';
import { isRepairWaitConsistent } from './summary';
import {
  experimentFormat, maxExperimentBytes, maxExperimentOperations, maxExperimentSteps,
  type ExperimentMeta, type ExperimentRecord, type ExperimentStep, type OperationResult, type RecordedStreamMessage,
} from './types';

const encoder = new TextEncoder();
const maxRecordRecoveries = 64;
const maxReplayMs = 30_000;
const visualCodes = ['visual.alias', 'visual.literal', 'visual.omit'] as const;
const operationStatuses = ['committed', 'ignored', 'rejected'] as const;
const diagnosticPhases = ['program', 'state', 'event', 'evaluation', 'output', 'tree'] as const;
const terminalPhases = ['complete', 'partial', 'cancelled', 'interrupted', 'failed'] as const;
const parsedRecords = new WeakSet<ExperimentRecord>();
const degradedRecords = new WeakSet<ExperimentRecord>();

function reject(message: string): never {
  throw new Error(message);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exact(value: Record<string, unknown>, fields: string[]): boolean {
  return Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

function member<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return allowed.some(item => item === value);
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function count(value: unknown): value is number {
  return timestamp(value) && Number.isSafeInteger(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function stateName(value: unknown): value is string {
  return nonEmpty(value) && !isReservedStateName(value);
}

function readEvent(input: unknown): UIEvent {
  if (!object(input)) reject('回放事件格式无效。');
  const parsed = readControlEvent(input);
  if (!parsed.ok) reject('回放事件类型或输入内容无效。');
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/u.test(parsed.event.eventId)) {
    reject('回放事件标识无效。');
  }
  return parsed.event;
}

function readRecovery(input: unknown): VisualRecovery {
  if (!object(input) || !exact(input, ['nodeId', 'component', 'prop', 'code'])) reject('外观记录格式无效。');
  const { nodeId, component, prop, code } = input;
  if (!nonEmpty(nodeId) || nodeId.length > 4096 || typeof component !== 'string' ||
      !Object.hasOwn(componentMetadata, component) || typeof prop !== 'string' || !member(visualCodes, code)) {
    reject('外观记录内容无效。');
  }
  const nodeType = component as UINode['type'];
  const fields = componentMetadata[nodeType].fields;
  const field = Object.hasOwn(fields, prop) ? fields[prop] : undefined;
  if (!field?.recovery || field.required ||
      (code === 'visual.alias' && (field.recovery.kind !== 'choice' || !field.recovery.aliases)) ||
      (code === 'visual.literal' && field.recovery.kind === 'choice')) {
    reject('外观记录与组件定义不符。');
  }
  return { nodeId, component: nodeType, prop, code };
}

function readResult(input: unknown): OperationResult {
  if (!object(input)) reject('操作结果格式无效。');
  const { status, durationMs, stateRevision, eventCount, changes, removed, diagnostic,
    visualRecoveryCount, visualRecoveries, preserveVisible } = input;
  const fields = ['status', 'durationMs', 'stateRevision', 'eventCount', 'changes', 'removed',
    'visualRecoveryCount', 'visualRecoveries'];
  if (preserveVisible === true) fields.push('preserveVisible');
  if (!member(operationStatuses, status) ||
      !exact(input, status === 'rejected' ? [...fields, 'diagnostic'] : fields) ||
      !timestamp(durationMs) || !count(stateRevision) || !count(eventCount) ||
      (status === 'rejected' && !member(diagnosticPhases, diagnostic))) {
    reject('操作结果格式无效。');
  }
  if (!object(changes) || !isStateValue(changes) || !Object.keys(changes).every(stateName) ||
      !Array.isArray(removed) || !isStateValue(removed) || !removed.every(stateName) ||
      new Set(removed).size !== removed.length || removed.some(name => Object.hasOwn(changes, name)) ||
      (status !== 'committed' && (Object.keys(changes).length !== 0 || removed.length !== 0))) {
    reject('操作状态差分无效。');
  }
  if (!count(visualRecoveryCount) || visualRecoveryCount > 1024 * 32 ||
      !Array.isArray(visualRecoveries) || visualRecoveries.length !== Math.min(visualRecoveryCount, maxRecordRecoveries)) {
    reject('外观记录超过限制或数量不一致。');
  }
  return { status, durationMs, stateRevision, eventCount, changes, removed, visualRecoveryCount,
    visualRecoveries: visualRecoveries.map(readRecovery),
    ...(preserveVisible === true && { preserveVisible }),
    ...(member(diagnosticPhases, diagnostic) ? { diagnostic } : {}) };
}

function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameData(item, b[i]));
  if (!object(a) || !object(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]));
}

class StreamOrder {
  terminal: Extract<RecordedStreamMessage, { type: 'answer.complete' | 'answer.error' }> | undefined;
  private readonly start: AnswerStreamStart;
  private rawText = '';
  private readonly rawBytes = new Utf8ByteCounter();
  private readonly repairDecisions = new RepairDecisions();
  private readonly publications = new RepairPublications();
  private pending?: { version: number; modelRecords: RepairRecord[] };
  private accepted: RepairRecord[] = [];
  private batch?: { candidate: boolean; count: number };
  private repairRequests = 0;
  private repairElapsedMs = 0;
  private baseline = false;
  private protectedRejection = false;

  constructor(private readonly mode: ExperimentMeta['mode']) {
    this.start = new AnswerStreamStart(mode === 'live');
  }

  add(message: RecordedStreamMessage, version: number, result: OperationResult | undefined): void {
    if (this.terminal ||
        (this.pending && (message.type !== 'program.snapshot' || message.program.version !== this.pending.version)) ||
        (this.batch?.candidate && !this.pending && message.type !== 'repair.records')) {
      reject('记录中的流消息顺序无效。');
    }
    if (this.baseline && !isAnswerTerminal(message)) reject('记录中的独立程序后应紧接生成终态。');
    const startProblem = this.start.check(message);
    if (startProblem) reject(startProblem);
    switch (message.type) {
      case 'answer.start':
      case 'model.lookup':
        break;
      case 'answer.paused':
        reject('模型实验记录不能包含回放暂停帧。');
        break;
      case 'model.delta': {
        if (this.mode !== 'live') reject('离线模拟记录不能包含模型原文。');
        const { delta } = message;
        if (this.rawBytes.append(delta) > maxModelSourceBytes) reject('记录中的模型原文超过大小限制。');
        this.rawText += delta;
        break;
      }
      case 'repair.status': {
        const { status, count, elapsedMs } = message;
        if (this.mode !== 'live' || (status === 'pending' ? this.batch !== undefined : !this.batch || count > this.batch.count)) {
          reject('记录中的修复批次顺序无效。');
        }
        if (status === 'pending') this.repairRequests++;
        else this.repairElapsedMs += elapsedMs;
        this.batch = status === 'pending' || status === 'candidate' ? { candidate: status === 'candidate', count } : undefined;
        break;
      }
      case 'repair.decision': {
        const problem = this.repairDecisions.check(message, this.rawText, this.mode === 'live', this.batch?.candidate === false);
        if (problem) reject(problem);
        break;
      }
      case 'repair.records': {
        if (this.mode !== 'live' || message.version <= version) reject('记录中的修复版本无效。');
        const modelRecords = message.repairs.filter(record => record.method === 'model');
        const additions = this.batch?.candidate ? this.batch.count : 0;
        if (modelRecords.length !== this.accepted.length + additions ||
            !this.accepted.every(record => modelRecords.some(next => sameRepairRecord(record, next)))) {
          reject('记录中的修复候选与历史修复不匹配。');
        }
        try {
          applyRepairRecords(this.rawText, message.repairs);
        } catch {
          reject('记录中的修复区间与模型原文不匹配。');
        }
        this.pending = { version: message.version, modelRecords };
        break;
      }
      case 'program.snapshot': {
        if (!this.pending && this.accepted.length && message.program.version > version) {
          reject('程序快照缺少累计修复记录。');
        }
        const modelRecords = this.pending?.modelRecords;
        const modelCount = modelRecords?.length ?? 0;
        const needsProtection = this.publications.shouldProtect(modelCount);
        if (result?.preserveVisible && !needsProtection) {
          reject('程序快照的可见保护与修复记录不匹配。');
        }
        if (needsProtection && !result?.preserveVisible && modelRecords?.some(({ code }) => code === 'model.jsx' || code === 'model.js')) {
          reject('记录中的局部程序修复缺少提交保护。');
        }
        if (result) {
          this.publications.observe(message.program.version, modelCount, result.status);
          if (result.preserveVisible && result.status === 'rejected') this.protectedRejection = true;
        }
        if (this.batch?.candidate && this.pending) {
          this.accepted = this.pending.modelRecords;
          this.batch = undefined;
        }
        this.pending = undefined;
        break;
      }
      case 'repair.baseline':
        if (!result?.preserveVisible || this.mode !== 'live' || this.batch || !this.protectedRejection || !this.publications.canUseBaseline ||
            !this.publications.validBaseline(message.program.version, version)) reject('记录中的独立程序与修复状态或版本不匹配。');
        if (message.repairs) {
          try {
            applyRepairRecords(this.rawText, message.repairs);
          } catch {
            reject('记录中的独立程序修复区间与模型原文不匹配。');
          }
        }
        this.baseline = true;
        break;
      case 'answer.complete':
      case 'answer.error':
        if (this.mode !== 'live' && (message.usage || message.repairWaitMs !== undefined)) {
          reject('离线模拟记录不能包含模型用量或修复等待时间。');
        }
        if (message.repairWaitMs !== undefined && !isRepairWaitConsistent(
          message.repairWaitMs, this.repairRequests, this.batch?.candidate === false ? null : this.repairElapsedMs,
        )) reject('记录中的修复等待时间与请求记录不匹配。');
        this.terminal = message;
        break;
    }
  }

  get degraded(): boolean {
    return this.protectedRejection && this.publications.unresolved;
  }

  get awaitingTerminal(): boolean {
    return this.baseline && !this.terminal;
  }

  finish(phase: typeof terminalPhases[number]): void {
    if (phase === 'interrupted' || phase === 'cancelled') {
      if (this.terminal || this.baseline) reject('记录中的生成终态不一致。');
      return;
    }
    if (this.degraded) {
      if (this.terminal && (phase === 'partial' || phase === 'failed')) return;
      reject('记录中的修复结果与生成终态不一致。');
    }
    if ((phase === 'complete' && this.terminal?.type === 'answer.complete') ||
        (phase === 'partial' && this.terminal?.type === 'answer.error' && this.terminal.partial === true) ||
        (phase === 'failed' && (!this.start.started || this.terminal?.type === 'answer.error'))) return;
    reject('记录中的生成终态不一致。');
  }
}

type RecordedState = {
  version: number;
  programs: Map<number, ProgramSnapshot>;
  state: Record<string, StateValue>;
  revision: number;
  events: number;
  recoveries: readonly VisualRecovery[];
  recoveryCount: number;
};

function eventType(component: UINode['type']): UIEvent['type'] | undefined {
  const control = componentMetadata[component].control;
  if (!control) return;
  if (control.event === 'onClick') return 'click';
  if (control.kind === 'number') return 'change';
  if (control.kind === 'number[]') return 'range';
  if (control.kind === 'string[]') return 'multiSelect';
  if (control.prop === 'checked') return 'check';
  return componentMetadata[component].fields.options ? 'select' : 'input';
}

function findNode(node: UINode, id: string): UINode | undefined {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const match = findNode(child, id);
    if (match) return match;
  }
}

function dynamicType(program: ProgramSnapshot, event: UIEvent): UINode['type'] | undefined {
  if (!program.views?.length || !/^dynamic_[1-9][0-9]*$/u.test(event.eventId)) return;
  let identity: unknown;
  try {
    identity = JSON.parse(event.nodeId);
  } catch {
    return;
  }
  if (!Array.isArray(identity) || identity.length !== 2) return;
  const [id, branch] = identity;
  const view = program.views.find(item => item.id === id);
  if (!view || !Array.isArray(branch) || !branch.length || branch.length > 256) return;
  let type: UINode['type'] | undefined;
  for (const segment of branch) {
    if (!Array.isArray(segment) || segment.length !== 2) return;
    const [site, key] = segment;
    if (!count(site) || !view.templates[site] || (key !== null && (!nonEmpty(key) || key.length > 128))) return;
    if (type && !componentMetadata[type].container) return;
    type = view.templates[site].type;
  }
  return JSON.stringify(identity) === event.nodeId ? type : undefined;
}

function allowedEvent(program: ProgramSnapshot, event: UIEvent): boolean {
  const staticallyBound = program.bindings.some(binding => binding.nodeId === event.nodeId && binding.eventId === event.eventId);
  const component = staticallyBound ? findNode(program.root, event.nodeId)?.type : dynamicType(program, event);
  return component !== undefined && eventType(component) === event.type;
}

function replayEvent(step: Extract<ExperimentStep, { kind: 'input' }>, snapshot: RuntimeSnapshot): UIEvent {
  const { event, version } = step;
  const { program, tree } = snapshot;
  if (version !== snapshot.version || !program || !tree || !dynamicType(program, event)) return event;
  const node = findNode(tree, event.nodeId);
  const control = node && componentMetadata[node.type].control;
  if (!node || !control || eventType(node.type) !== event.type) return event;
  // 动态控件的标识稳定，事件编号取决于试算次数。仍由控制器核对当前绑定。
  const id = Object.getOwnPropertyDescriptor(node.props, control.event)?.value;
  return typeof id === 'string' && /^dynamic_[1-9][0-9]*$/u.test(id) ? { ...event, eventId: id } : event;
}

function readStep(input: unknown, answerId: string): ExperimentStep {
  if (!object(input) || !timestamp(input.atMs)) reject('回放步骤格式无效。');
  const { kind, atMs } = input;
  if (kind === 'stream') {
    const message = parseStreamMessage(input.message, answerId);
    if (!message) reject('记录中包含无效的流消息或程序快照。');
    if (message.type === 'markdown.delta') reject('实验记录不能包含临时正文。');
    if (message.type === 'model.lookup.start') reject('实验记录不能包含临时组件查阅。');
    const fields = ['kind', 'atMs', 'message'];
    if (isProgramPublication(message) && exact(input, [...fields, 'result'])) {
      return { kind, atMs, message, result: readResult(input.result) };
    }
    if (!isProgramPublication(message) && exact(input, fields)) return { kind, atMs, message };
  }
  if (kind === 'input' && exact(input, ['kind', 'atMs', 'version', 'event', 'result']) &&
      count(input.version) && input.version > 0) {
    const result = readResult(input.result);
    if (result.preserveVisible) reject('本地操作不能包含程序可见保护。');
    return { kind, atMs, version: input.version, event: readEvent(input.event), result };
  }
  return reject('回放步骤格式无效。');
}

function readOperation(step: ExperimentStep, baseline: RecordedState): void {
  const result = step.result;
  if (!result) return;
  let program: ProgramSnapshot | undefined;
  let version: number;
  if (step.kind === 'input') {
    version = step.version;
    const source = baseline.programs.get(version);
    if (!source || !allowedEvent(source, step.event)) reject('记录中的事件与已提交程序的控件绑定不匹配。');
  } else if (isProgramPublication(step.message)) {
    program = step.message.program;
    version = program.version;
  } else return;
  const input = step.kind === 'input';
  const committed = result.status === 'committed';
  const advance = input && committed ? 1 : 0;
  if (result.eventCount !== baseline.events + advance || result.stateRevision !== baseline.revision + advance ||
      (input && (!baseline.version || version !== baseline.version) && result.status !== 'ignored') ||
      (!input && version <= baseline.version && result.status !== 'ignored')) reject('操作版本或计数与记录顺序不一致。');
  if (!committed) {
    if (result.visualRecoveryCount !== baseline.recoveryCount || !sameData(result.visualRecoveries, baseline.recoveries)) {
      reject('未提交的操作改变了外观记录。');
    }
    return;
  }
  const state = { ...baseline.state, ...result.changes };
  for (const key of result.removed) {
    if (input || !Object.hasOwn(baseline.state, key)) reject('记录删除了无效的状态项。');
    delete state[key];
  }
  if (input) {
    for (const [key, value] of Object.entries(result.changes)) {
      if (!Object.hasOwn(baseline.state, key) || !sameStateKind(baseline.state[key], value)) {
        reject('操作改变了未声明的状态或状态类型。');
      }
    }
  } else if (program) {
    const declared = Object.entries(program.states);
    const matches = declared.length === Object.keys(state).length && declared.every(([key, initial]) => {
      const expected = Object.hasOwn(baseline.state, key) ? baseline.state[key] : initial;
      return Object.hasOwn(state, key) && sameStateKind(initial, expected) && sameData(expected, state[key]);
    });
    if (!matches) reject('快照提交的状态与程序声明不一致。');
  }
  if (!isStateValue(state)) reject('记录中的状态超过预算。');
  if (program) baseline.programs.set(version, program);
  Object.assign(baseline, { version, state, revision: result.stateRevision, events: result.eventCount,
    recoveries: result.visualRecoveries, recoveryCount: result.visualRecoveryCount });
}

function freeze<Data>(value: Data): Data {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

export function parseExperiment(text: string): ExperimentRecord {
  if (typeof text !== 'string' || text.length > maxExperimentBytes || encoder.encode(text).byteLength > maxExperimentBytes) {
    reject('实验回放文件超过大小限制。');
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    reject('无法读取实验回放文件。');
  }
  if (!object(data) || !exact(data, ['format', 'answerId', 'mode', 'protocol', 'phase', 'elapsedMs', 'truncated', 'steps']) ||
      data.format !== experimentFormat) reject('请选择支持版本的完整实验回放文件。');
  const { answerId, mode, protocol, phase, elapsedMs, truncated, steps } = data;
  if (truncated !== false || phase === 'running') reject('实验记录未完成或已截断，无法回放。');
  if (!isAnswerId(answerId) || (mode !== 'mock' && mode !== 'live') || !member(modelProtocols, protocol) ||
      !member(terminalPhases, phase) || !timestamp(elapsedMs) || !Array.isArray(steps)) reject('实验记录的基本信息无效。');
  if (steps.length > maxExperimentSteps) reject('实验记录步骤超过数量限制。');

  const stream = new StreamOrder(mode);
  const baseline: RecordedState = {
    version: 0, programs: new Map(), state: {}, revision: 0, events: 0, recoveries: [], recoveryCount: 0,
  };
  let operations = 0;
  let lastTime = 0;
  const validated = steps.map(raw => {
    const step = readStep(raw, answerId);
    if (step.atMs < lastTime || (step.kind === 'stream' && step.atMs > elapsedMs)) {
      reject('记录中的步骤时间顺序无效。');
    }
    lastTime = step.atMs;
    if (step.kind === 'stream') stream.add(step.message, baseline.version, step.result);
    else if (stream.awaitingTerminal) reject('记录中的独立程序后应紧接生成终态。');
    if (step.result) {
      if (++operations > maxExperimentOperations) reject('实验记录操作超过数量限制。');
      readOperation(step, baseline);
    }
    return step;
  });
  stream.finish(phase);
  const record = freeze<ExperimentRecord>({
    format: experimentFormat, answerId, mode, protocol, phase, elapsedMs, truncated, steps: validated,
  });
  parsedRecords.add(record);
  if (stream.degraded) degradedRecords.add(record);
  return record;
}

export function readReplaySource(record: ExperimentRecord) {
  let rawText = '';
  let version = 0;
  let repairs: readonly RepairRecord[] = [];
  let pending: readonly RepairRecord[] = [];
  for (const step of record.steps) {
    if (step.kind !== 'stream') continue;
    const { message, result } = step;
    if (message.type === 'model.delta') rawText += message.delta;
    if (message.type === 'repair.records') pending = message.repairs;
    if (isProgramPublication(message)) {
      if (result?.status === 'committed') {
        version = message.program.version;
        repairs = message.type === 'program.snapshot' ? pending : message.repairs ?? [];
      }
      pending = [];
    }
  }
  const recovery = repairs.length ? { repairs, effectiveText: applyRepairRecords(rawText, repairs) } : null;
  return { rawText, recovery, version };
}

function matchingChange(previous: RuntimeSnapshot, current: RuntimeSnapshot, recorded: OperationResult): boolean {
  const { changes, removed } = stateDifference(previous.state, current.state);
  const recordedRemovals = new Set(recorded.removed);
  return sameData(changes, recorded.changes) && removed.length === recorded.removed.length &&
    removed.every(key => recordedRemovals.has(key));
}

export async function replayExperiment(
  record: ExperimentRecord, controller: RuntimeController, signal: AbortSignal, onStep?: (completed: number) => void,
): Promise<{ operations: number; mismatches: number }> {
  if (!parsedRecords.has(record)) reject('请先校验完整实验回放记录。');
  if (controller.answerId !== record.answerId || controller.getSnapshot().program !== null) {
    reject('回放需要一个与记录匹配的新运行会话。');
  }
  const limit = AbortSignal.timeout(maxReplayMs);
  const stopping = AbortSignal.any([signal, limit]);
  const stop = () => controller.dispose();
  stopping.addEventListener('abort', stop, { once: true });
  let expectedVersion = 0;
  let operations = 0;
  let mismatches = 0;
  try {
    for (const step of record.steps) {
      stopping.throwIfAborted();
      if (step.kind === 'stream' && isAnswerTerminal(step.message) && degradedRecords.has(record) &&
          record.phase !== (hasVisibleAnswer(controller.getSnapshot().tree) ? 'partial' : 'failed')) {
        reject('本地重算的可显示内容与记录终态不匹配。');
      }
      if (!step.result) continue;
      const before = controller.getSnapshot();
      const program = step.kind === 'stream' && isProgramPublication(step.message) ? step.message.program : undefined;
      if (step.result.status === 'committed' && program) expectedVersion = program.version;
      const result = step.kind === 'input' ? await controller.dispatch(replayEvent(step, before), step.version)
        : program ? await controller.apply(program, stopping, step.result.preserveVisible ? { preserveVisible: true } : undefined)
          : reject('回放步骤格式无效。');
      stopping.throwIfAborted();
      const after = controller.getSnapshot();
      if (result.status !== step.result.status ||
          (result.status === 'rejected' ? result.diagnostic.phase : undefined) !== step.result.diagnostic ||
          after.version !== expectedVersion || after.stateRevision !== step.result.stateRevision ||
          after.eventCount !== step.result.eventCount || after.visualRecoveryCount !== step.result.visualRecoveryCount ||
          !sameData(after.visualRecoveries, step.result.visualRecoveries) || !matchingChange(before, after, step.result)) {
        mismatches++;
      }
      operations++;
      onStep?.(operations);
    }
    stopping.throwIfAborted();
    return { operations, mismatches };
  } catch {
    controller.dispose();
    if (signal.aborted) throw new DOMException('已取消实验回放。', 'AbortError');
    if (limit.aborted) reject('实验回放超过执行时限。');
    return reject('无法完成实验回放。');
  } finally {
    stopping.removeEventListener('abort', stop);
  }
}
