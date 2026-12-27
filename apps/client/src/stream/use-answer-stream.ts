import { applyRepairRecords, maxModelSourceBytes, Utf8ByteCounter, type RepairRecord, type RepairStatus, type StreamMessage } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';
import type { ExperimentJournal } from '../experiment/journal';
import { useEffect, useRef, useState } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { readStreamMessages, StreamReadError } from './read-stream';

export type AnswerPhase = 'idle' | 'running' | 'paused' | 'complete' | 'partial' | 'cancelled' | 'interrupted' | 'failed';

type StreamDiagnostic = Extract<StreamMessage, { type: 'diagnostic' }>;
type AnswerDiagnostic = Pick<StreamDiagnostic, 'stage' | 'line' | 'column' | 'message' | 'recoverable'>;

type RequestOptions<Request> = Request extends { answerId: string } ? Omit<Request, 'answerId'> : never;

interface MessageEntry {
  type: StreamMessage['type'];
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

interface AnswerView {
  journal?: ExperimentJournal;
  phase: AnswerPhase;
  rawText: string;
  version: number;
  recovery: AnswerRecovery | null;
  modelRepairs: readonly ModelRepairProgress[];
  controller: RuntimeController | null;
  entries: readonly MessageEntry[];
  error: string | null;
}

interface Session {
  journal?: ExperimentJournal;
  controller: RuntimeController;
  transport: AbortController;
  phase: AnswerPhase;
  modelRepairs: readonly ModelRepairProgress[];
  rawText: string;
  publishedText: string;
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

const emptyView: AnswerView = {
  phase: 'idle', controller: null, rawText: '', version: 0, recovery: null, modelRepairs: [], entries: [], error: null,
};

function sameRepair(a: RepairRecord, b: RepairRecord) {
  return a.start === b.start && a.end === b.end && a.replacement === b.replacement &&
    a.code === b.code && a.line === b.line && a.column === b.column;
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
  return session.rawText;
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
      session.transport.abort();
      session.controller.dispose();
    }
  }

  useEffect(() => release, []);

  function update(session: Session, entry?: MessageEntry, error: string | null = null,
    committed?: Pick<AnswerView, 'version' | 'recovery'>) {
    const { phase, controller, modelRepairs } = session;
    const rawText = takeSource(session);
    setView((current) => current.controller === controller ? {
      ...current,
      ...committed,
      phase,
      rawText,
      modelRepairs,
      entries: entry ? [...current.entries, entry] : current.entries,
      error,
    } : current);
  }

  function listening(session: Session) {
    return active.current === session && !session.transport.signal.aborted;
  }

  function publishSource(session: Session) {
    if (session.rawText === session.publishedText) return;
    const rawText = takeSource(session);
    setView(current => current.controller === session.controller ? { ...current, rawText } : current);
  }

  function queueSourceUpdate(session: Session) {
    if (session.cancelSourceUpdate) return;
    const cancel = scheduleSourceUpdate(() => {
      if (session.cancelSourceUpdate === cancel && listening(session)) publishSource(session);
    });
    session.cancelSourceUpdate = cancel;
  }

  function finish(session: Session, phase: Exclude<AnswerPhase, 'idle' | 'paused' | 'running'>, entry?: MessageEntry, error?: string) {
    if (!listening(session)) return;
    const modelRepair = session.modelRepairs.at(-1);
    if (modelRepair?.status === 'pending' || modelRepair?.status === 'candidate') {
      const previous = session.modelRepairs.slice(0, -1);
      session.modelRepairs = phase === 'cancelled' ? previous : [...previous, {
        ...modelRepair, status: 'failed', elapsedMs: modelRepair.status === 'candidate' ? modelRepair.elapsedMs : undefined,
      }];
    }
    session.phase = phase;
    session.journal?.finish(phase);
    session.transport.abort();
    update(session, entry, error);
  }

  async function consume(session: Session, request: RequestOptions<Request>) {
    const { controller, transport: { signal } } = session;
    const { answerId } = controller;
    const live = 'mode' in request && request.mode === 'live';
    const sourceBytes = new Utf8ByteCounter();
    let started = false;
    let phaseOnError: 'interrupted' | 'failed' = 'interrupted';
    let pending: { version: number; recovery: AnswerRecovery; modelRecords: readonly RepairRecord[] } | undefined;
    let acceptedRecords: readonly RepairRecord[] = [];

    try {
      const response = await post(url, { ...request, answerId }, signal);
      if (!response.ok && !resumeUrl) phaseOnError = 'failed';
      for await (const message of readStreamMessages(response, answerId, unavailableMessage)) {
        if (!listening(session)) return;
        if (message.type === 'answer.start' ? started : !started) throw new StreamReadError('流消息顺序无效。');
        if (!live && (message.type === 'answer.complete' || message.type === 'answer.error') && message.usage) {
          throw new StreamReadError('当前来源不接受模型用量。');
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
            started = true;
            update(session, { type: message.type });
            break;
          case 'model.delta': {
            if (!live) throw new StreamReadError('当前来源不接受模型原文。');
            const { delta } = message;
            if (sourceBytes.append(delta) > maxModelSourceBytes) throw new StreamReadError('模型原文超过大小限制。');
            // 原文只属于当前用户提交的这次回答，不复制到消息日志。
            session.rawText += delta;
            queueSourceUpdate(session);
            break;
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
                !acceptedRecords.every((record) => modelRecords.some((next) => sameRepair(record, next)))) {
              throw new StreamReadError('模型修复候选与程序快照不匹配。');
            }
            try {
              const effectiveText = applyRepairRecords(session.rawText, repairs);
              pending = { version, recovery: { effectiveText, repairs }, modelRecords };
            } catch {
              throw new StreamReadError('修复记录中的原文区间无效。');
            }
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
          case 'program.snapshot': {
            const { version } = message.program;
            if (acceptedRecords.length && !pending && version > controller.getSnapshot().version) {
              throw new StreamReadError('程序快照缺少累计模型修复记录。');
            }
            publishSource(session);
            const startedAt = performance.now();
            const result = await controller.apply(message.program, signal);
            if (!listening(session)) return;
            session.journal?.stream(message, { result, snapshot: controller.getSnapshot(), durationMs: performance.now() - startedAt });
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
            session.journal?.stream(message);
            finish(session, 'complete', { type: message.type });
            return;
          case 'answer.error': {
            session.journal?.stream(message);
            const tree = controller.getSnapshot().tree;
            const hasPreview = tree !== null && (tree.children === undefined || tree.children.length > 0);
            const partial = message.partial && hasPreview;
            const reason = message.partial && !hasPreview ? '模型未返回可显示的内容。' : message.message;
            finish(session, partial ? 'partial' : 'failed', { type: message.type }, reason);
            return;
          }
        }
        if (message.type !== 'program.snapshot') session.journal?.stream(message);
      }
      finish(session, 'interrupted', undefined, interruptedMessage);
    } catch (error) {
      finish(session, phaseOnError, undefined, error instanceof StreamReadError ? error.message : interruptedMessage);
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
      modelRepairs: [],
      rawText: '',
      publishedText: '',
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
