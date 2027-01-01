import { applyRepairRecords, maxModelSourceBytes, Utf8ByteCounter, utf8ByteLength, type RepairRecord, type RepairStatus, type StreamMessage } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';
import type { ExperimentJournal } from '../experiment/journal';
import { completedRepairDuration, isRepairWaitConsistent } from '../experiment/summary';
import { useEffect, useRef, useState } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { AnswerStreamStart } from './answer-stream-start';
import { readStreamMessages, StreamReadError } from './read-stream';
import { RepairDecisions } from './repair-decisions';
import { hasVisibleAnswer, isAnswerTerminal, isProgramPublication, RepairPublications, sameRepairRecord } from './repair-publications';

export type AnswerPhase = 'idle' | 'running' | 'paused' | 'complete' | 'partial' | 'cancelled' | 'interrupted' | 'failed';

type StreamDiagnostic = Extract<StreamMessage, { type: 'diagnostic' }>;
type AnswerDiagnostic = Pick<StreamDiagnostic, 'stage' | 'line' | 'column' | 'message' | 'recoverable'>;

type RequestOptions<Request> = Request extends { answerId: string } ? Omit<Request, 'answerId'> : never;

export interface MessageEntry {
  type: Exclude<StreamMessage['type'], 'markdown.delta' | 'model.lookup' | 'model.lookup.start'>;
  version?: number;
  result?: RuntimeResult['status'];
  detail?: string;
  diagnostic?: AnswerDiagnostic;
}

export interface AnswerRecovery {
  effectiveText: string;
  repairs: readonly RepairRecord[];
}

interface ModelRepairProgress {
  status: RepairStatus | 'applied';
  count: number;
  elapsedMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  candidateVersion?: number;
}

interface MarkdownPreview {
  text: string;
  version: number;
}

type LookupActivity = Readonly<{ pending: boolean; batches: readonly (readonly string[])[] }>;

interface AnswerView {
  journal?: ExperimentJournal;
  phase: AnswerPhase;
  rawText: string;
  markdownPreview: MarkdownPreview | null;
  readonly lookup: LookupActivity;
  version: number;
  recovery: AnswerRecovery | null;
  modelRepairs: readonly ModelRepairProgress[];
  controller: RuntimeController | null;
  entries: readonly MessageEntry[];
  error: string | null;
  diagnosticFailure?: boolean;
}

type CommittedSource = Pick<AnswerView, 'version' | 'recovery'>;

interface Session {
  journal?: ExperimentJournal;
  controller: RuntimeController;
  transport: AbortController;
  phase: AnswerPhase;
  lookup: LookupActivity;
  modelRepairs: readonly ModelRepairProgress[];
  rawText: string;
  publishedText: string;
  markdownText: string;
  publishedMarkdown: MarkdownPreview | null;
  cancelSourceUpdate?: () => void;
}

interface StreamOptions<Request> {
  createJournal?: (request: RequestOptions<Request>, answerId: string) => ExperimentJournal;
  url: string;
  resumeUrl?: string;
  recoverAppearance?: boolean;
  unavailableMessage: string;
  interruptedMessage: string;
}

const emptyLookup: LookupActivity = Object.freeze({ pending: false, batches: Object.freeze([]) });

const emptyView: AnswerView = {
  phase: 'idle', controller: null, rawText: '', markdownPreview: null, lookup: emptyLookup,
  version: 0, recovery: null, modelRepairs: [], entries: [], error: null,
};

function recoverSource(rawText: string, repairs: readonly RepairRecord[]): AnswerRecovery {
  try {
    return { effectiveText: applyRepairRecords(rawText, repairs), repairs };
  } catch {
    throw new StreamReadError('修复记录中的原文区间无效。');
  }
}

function post(url: string, payload: object, signal: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

function scheduleSourceUpdate(publish: () => void) {
  const canDraw = !globalThis.document?.hidden && typeof requestAnimationFrame === 'function' &&
    typeof cancelAnimationFrame === 'function';
  const frame = canDraw ? requestAnimationFrame(publish) : undefined;
  // 页面切到后台后，已登记的绘制回调也可能暂停。
  const timer = setTimeout(publish, frame === undefined ? 16 : 50);
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

function cancelSourceUpdate(session: Session) {
  const cancel = session.cancelSourceUpdate;
  session.cancelSourceUpdate = undefined;
  cancel?.();
}

function takeSource(session: Session) {
  cancelSourceUpdate(session);
  session.publishedText = session.rawText;
  const { markdownText } = session;
  const { version } = session.controller.getSnapshot();
  if (!markdownText) session.publishedMarkdown = null;
  else if (session.publishedMarkdown?.text !== markdownText || session.publishedMarkdown.version !== version) {
    session.publishedMarkdown = { text: markdownText, version };
  }
  return { rawText: session.rawText, markdownPreview: session.publishedMarkdown };
}

export function useAnswerStream<Request extends { answerId: string }>({
  url, resumeUrl, recoverAppearance = false, createJournal, unavailableMessage, interruptedMessage,
}: StreamOptions<Request>) {
  const [view, setView] = useState(emptyView);
  const active = useRef<Session | null>(null);

  function release() {
    const session = active.current;
    active.current = null;
    if (session) {
      cancelSourceUpdate(session);
      session.markdownText = '';
      session.publishedMarkdown = null;
      session.transport.abort();
      session.controller.dispose();
    }
  }

  useEffect(() => release, []);

  function update(session: Session, entry?: MessageEntry, error: string | StreamReadError | null = null,
    committed?: CommittedSource) {
    const { phase, controller, modelRepairs, lookup } = session;
    const source = takeSource(session);
    setView((current) => current.controller === controller ? {
      ...current,
      ...committed,
      phase,
      ...source,
      lookup,
      modelRepairs,
      entries: entry ? [...current.entries, entry] : current.entries,
      error: error instanceof StreamReadError ? error.message : error,
      diagnosticFailure: error instanceof StreamReadError && error.kind === 'protocol',
    } : current);
  }

  function listening(session: Session) {
    return active.current === session && !session.transport.signal.aborted;
  }

  function publishSource(session: Session) {
    if (session.rawText === session.publishedText && session.markdownText === (session.publishedMarkdown?.text ?? '')) return;
    const source = takeSource(session);
    setView(current => current.controller === session.controller ? { ...current, ...source } : current);
  }

  function queueSourceUpdate(session: Session) {
    if (session.cancelSourceUpdate) return;
    const cancel = scheduleSourceUpdate(() => {
      if (session.cancelSourceUpdate === cancel && listening(session)) publishSource(session);
    });
    session.cancelSourceUpdate = cancel;
  }

  function finish(session: Session, phase: Exclude<AnswerPhase, 'idle' | 'paused' | 'running'>,
    entry?: MessageEntry, error?: string | StreamReadError, committed?: CommittedSource) {
    if (!listening(session)) return;
    const modelRepair = session.modelRepairs.at(-1);
    if (modelRepair?.status === 'pending' || modelRepair?.status === 'candidate') {
      const previous = session.modelRepairs.slice(0, -1);
      session.modelRepairs = phase === 'cancelled' ? previous : [...previous, {
        ...modelRepair, status: 'failed', elapsedMs: modelRepair.status === 'candidate' ? modelRepair.elapsedMs : undefined,
      }];
    }
    session.phase = phase;
    if (session.lookup.pending) {
      session.lookup = session.lookup.batches.length ? Object.freeze({ ...session.lookup, pending: false }) : emptyLookup;
    }
    session.markdownText = '';
    session.journal?.finish(phase);
    session.transport.abort();
    update(session, entry, error, committed);
  }

  async function consume(session: Session, request: RequestOptions<Request>) {
    const { controller, transport: { signal } } = session;
    const { answerId } = controller;
    const mode = 'mode' in request && request.mode;
    const live = mode === 'live';
    const allowsMarkdown = !resumeUrl && (live || mode === 'mock') &&
      'protocol' in request && (request.protocol === 'cfg' || request.protocol === 'json');
    const sourceBytes = new Utf8ByteCounter();
    const repairDecisions = new RepairDecisions();
    const publications = new RepairPublications();
    const streamStart = new AnswerStreamStart(live && !resumeUrl);
    let markdownBytes = 0;
    let phaseOnError: 'interrupted' | 'failed' = 'interrupted';
    let pending: { version: number; recovery: AnswerRecovery; modelRecords: readonly RepairRecord[] } | undefined;
    let lastRepair: { version: number; length: number; repairs: readonly RepairRecord[] } | undefined;
    let acceptedRecords: readonly RepairRecord[] = [];
    let baseline: { message: Extract<StreamMessage, { type: 'repair.baseline' }>; recovery: AnswerRecovery | null } | undefined;

    try {
      const response = await post(url, { ...request, answerId }, signal);
      if (!response.ok && !resumeUrl) phaseOnError = 'failed';
      for await (const message of readStreamMessages(response, answerId, unavailableMessage)) {
        if (!listening(session)) return;
        if (baseline && !isAnswerTerminal(message)) throw new StreamReadError('独立程序后应紧接生成终态。');
        const startProblem = streamStart.check(message);
        if (startProblem) throw new StreamReadError(startProblem);
        if (isAnswerTerminal(message)) {
          if (!live && (message.usage || message.repairWaitMs !== undefined)) {
            throw new StreamReadError('当前来源不接受模型用量或修复等待时间。');
          }
          if (message.repairWaitMs !== undefined && !isRepairWaitConsistent(
            message.repairWaitMs, session.modelRepairs.length, completedRepairDuration(session.modelRepairs),
          )) throw new StreamReadError('修复等待时间与请求记录不匹配。');
        }
        if (pending && (message.type !== 'program.snapshot' || message.program.version !== pending.version)) {
          throw new StreamReadError('修复记录与程序快照不匹配。');
        }
        const latestRepair = session.modelRepairs.at(-1);
        const candidate = latestRepair?.status === 'candidate' ? latestRepair : undefined;
        if (candidate && !pending && message.type !== 'repair.records') {
          throw new StreamReadError('模型修复候选缺少对应记录。');
        }

        switch (message.type) {
          case 'answer.start':
            update(session, { type: message.type });
            break;
          case 'model.lookup.start':
            session.lookup = Object.freeze({ ...session.lookup, pending: true });
            update(session);
            continue;
          case 'model.lookup': {
            session.journal?.stream(message);
            const batch = Object.freeze([...message.components]);
            session.lookup = Object.freeze({ pending: false, batches: Object.freeze([...session.lookup.batches, batch]) });
            update(session);
            continue;
          }
          case 'model.delta': {
            if (!live) throw new StreamReadError('当前来源不接受模型原文。');
            const { delta } = message;
            if (sourceBytes.append(delta) > maxModelSourceBytes) throw new StreamReadError('模型原文超过大小限制。');
            // 原文只属于当前用户提交的这次回答，不复制到消息日志。
            session.rawText += delta;
            queueSourceUpdate(session);
            break;
          }
          case 'markdown.delta': {
            if (!allowsMarkdown) throw new StreamReadError('当前来源不接受临时正文。');
            const { offset, delta } = message;
            if (offset !== session.markdownText.length) throw new StreamReadError('临时正文偏移不连续。');
            markdownBytes += utf8ByteLength(delta);
            if (markdownBytes > maxModelSourceBytes) throw new StreamReadError('临时正文超过大小限制。');
            session.markdownText += delta;
            // 首段立即可读，同一开放块的后续帧与原文共用一次绘制更新。
            if (offset === 0) publishSource(session);
            else queueSourceUpdate(session);
            continue;
          }
          case 'repair.records': {
            if (!live) throw new StreamReadError('当前来源不接受模型修复记录。');
            const { version, repairs } = message;
            if (version <= controller.getSnapshot().version) throw new StreamReadError('修复记录对应的版本已过期。');
            const modelRecords = repairs.filter(({ method }) => method === 'model');
            if (!candidate && modelRecords.length > acceptedRecords.length) {
              throw new StreamReadError('模型修复记录缺少对应候选。');
            }
            if (modelRecords.length !== acceptedRecords.length + (candidate?.count ?? 0) ||
                !acceptedRecords.every((record) => modelRecords.some((next) => sameRepairRecord(record, next)))) {
              throw new StreamReadError('模型修复候选与程序快照不匹配。');
            }
            pending = { version, recovery: recoverSource(session.rawText, repairs), modelRecords };
            publishSource(session);
            break;
          }
          case 'repair.status': {
            if (!live) throw new StreamReadError('当前来源不接受模型修复状态。');
            const { status, count, elapsedMs, inputTokens, outputTokens } = message;
            const progress = { status, count, elapsedMs, inputTokens, outputTokens };
            if (status === 'pending' && latestRepair?.status !== 'pending') {
              session.modelRepairs = [...session.modelRepairs, progress];
            } else if (status !== 'pending' && latestRepair?.status === 'pending' && count <= latestRepair.count) {
              session.modelRepairs = [...session.modelRepairs.slice(0, -1), progress];
            } else {
              throw new StreamReadError('模型修复状态顺序无效。');
            }
            update(session);
            break;
          }
          case 'repair.decision': {
            const problem = repairDecisions.check(message, session.rawText, live, latestRepair?.status === 'pending');
            if (problem) throw new StreamReadError(problem);
            break;
          }
          case 'repair.baseline': {
            if (!live || latestRepair?.status === 'pending' || !publications.validBaseline(message.program.version, controller.getSnapshot().version)) {
              throw new StreamReadError('独立程序与修复状态或版本不匹配。');
            }
            baseline = { message, recovery: message.repairs ? recoverSource(session.rawText, message.repairs) : null };
            continue;
          }
          case 'program.snapshot': {
            const { version } = message.program;
            if (acceptedRecords.length && !pending && version > controller.getSnapshot().version) {
              throw new StreamReadError('程序快照缺少累计模型修复记录。');
            }
            publishSource(session);
            const startedAt = performance.now();
            const modelCount = pending?.modelRecords.length ?? 0;
            const protection = publications.shouldProtect(modelCount) ? { preserveVisible: true as const } : undefined;
            const result = await controller.apply(message.program, signal, protection);
            if (!listening(session)) return;
            publications.observe(version, modelCount, result.status);
            // 普通快照结束当前正文块。异步模型修复候选可能在块还开放时完成。
            if (!candidate && result.status !== 'ignored') session.markdownText = '';
            session.journal?.stream(message, { result, snapshot: controller.getSnapshot(), durationMs: performance.now() - startedAt, ...protection });
            if (candidate && pending) {
              acceptedRecords = pending.modelRecords;
              session.modelRepairs = [...session.modelRepairs.slice(0, -1), {
                ...candidate, candidateVersion: version, status: result.status === 'committed' ? 'applied' : 'rejected',
              }];
            }
            if (result.status === 'committed') {
              session.modelRepairs = session.modelRepairs.map(batch =>
                batch.status === 'rejected' && batch.candidateVersion !== undefined && version >= batch.candidateVersion
                  ? { ...batch, status: 'applied' }
                  : batch);
            }
            const detail = result.status === 'rejected'
              ? `${result.diagnostic.phase} ${result.diagnostic.path} ${result.diagnostic.message}`
              : undefined;
            const committed = result.status === 'committed' ? { version, recovery: pending?.recovery ?? null } : undefined;
            lastRepair = committed?.recovery
              ? { version, length: session.rawText.length, repairs: committed.recovery.repairs }
              : undefined;
            pending = undefined;
            update(session, { type: message.type, version, result: result.status, detail }, null, committed);
            break;
          }
          case 'diagnostic': {
            const { type, stage, line, column, message: reason, recoverable } = message;
            update(session, { type, diagnostic: { stage, line, column, message: reason, recoverable } });
            break;
          }
          case 'answer.paused':
            if (!resumeUrl) throw new StreamReadError('流消息顺序无效。');
            session.phase = 'paused';
            update(session, { type: message.type });
            break;
          case 'answer.complete':
          case 'answer.error': {
            let committed: CommittedSource | undefined;
            if (baseline && publications.canUseBaseline) {
              const { message: publication, recovery } = baseline;
              const startedAt = performance.now();
              const result = await controller.apply(publication.program, signal, { preserveVisible: true });
              if (!listening(session)) return;
              const version = publication.program.version;
              session.journal?.stream(publication, {
                result, snapshot: controller.getSnapshot(), durationMs: performance.now() - startedAt, preserveVisible: true,
              });
              update(session, { type: publication.type, version, result: result.status });
              if (result.status === 'committed') committed = { version, recovery };
            }
            // 只在成功终态对齐已生效的修复，不接纳被拒绝的后缀。
            if (message.type === 'answer.complete' && !publications.unresolved && lastRepair && lastRepair.length < session.rawText.length) {
              const { version, repairs } = lastRepair;
              committed = { version, recovery: recoverSource(session.rawText, repairs) };
            }
            // 上游说明只在当前页面显示，回放与导出继续使用本机分类。
            if (message.type === 'answer.error' && message.providerMessage) {
              const { providerMessage, ...record } = message;
              session.journal?.stream(record);
            } else session.journal?.stream(message);
            const hasPreview = hasVisibleAnswer(controller.getSnapshot().tree);
            const entry = { type: message.type };
            if (publications.unresolved) {
              const reason = hasPreview ? '模型修复未通过本地校验，已保留可用内容。' : '模型修复未通过本地校验，未生成可显示的内容。';
              finish(session, hasPreview ? 'partial' : 'failed', entry, new StreamReadError(reason), committed);
            } else if (message.type === 'answer.complete') {
              finish(session, 'complete', entry, undefined, committed);
            } else {
              const reason = message.partial && !hasPreview ? '模型未返回可显示的内容。' : message.providerMessage ?? message.message;
              finish(session, message.partial && hasPreview ? 'partial' : 'failed', entry, reason);
            }
            return;
          }
        }
        if (!isProgramPublication(message)) session.journal?.stream(message);
      }
      finish(session, 'interrupted', undefined, interruptedMessage);
    } catch (error) {
      finish(session, phaseOnError, undefined, error instanceof StreamReadError ? error : interruptedMessage);
    }
  }

  function start(options: RequestOptions<Request>) {
    if (active.current && listening(active.current)) return false;
    release();

    const answerId = crypto.randomUUID();
    const journal = createJournal?.(options, answerId);
    const session: Session = {
      journal,
      controller: new RuntimeController(answerId, new WorkerEngine(), {
        recoverAppearance,
        onInteraction: journal && ((event, version, result, snapshot, durationMs) => {
          journal.input(event, version, { result, snapshot, durationMs });
        }),
      }),
      transport: new AbortController(),
      phase: 'running',
      lookup: emptyLookup,
      modelRepairs: [],
      rawText: '',
      publishedText: '',
      markdownText: '',
      publishedMarkdown: null,
    };
    active.current = session;
    setView({ ...emptyView, journal, phase: session.phase, controller: session.controller });
    void consume(session, options);
    return true;
  }

  async function resume() {
    const session = active.current;
    if (!resumeUrl || !session || session.phase !== 'paused' || !listening(session)) return;
    session.phase = 'running';
    update(session);

    try {
      const response = await post(resumeUrl, { answerId: session.controller.answerId }, session.transport.signal);
      if (!response.ok) throw new Error('服务器未能继续回放。');
    } catch {
      finish(session, 'interrupted', undefined, '服务器未能继续回放。');
    }
  }

  function cancel() {
    if (active.current) finish(active.current, 'cancelled');
  }

  return { ...view, start, resume, cancel };
}
