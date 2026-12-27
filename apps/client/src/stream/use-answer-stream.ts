import { applyRepairRecords, maxModelSourceBytes, type RepairRecord, type RepairStatus, type StreamMessage } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';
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
}

interface AnswerView {
  phase: AnswerPhase;
  rawText: string;
  version: number;
  recovery: AnswerRecovery | null;
  modelRepair: ModelRepairProgress | null;
  controller: RuntimeController | null;
  entries: readonly MessageEntry[];
  error: string | null;
}

interface Session {
  controller: RuntimeController;
  transport: AbortController;
  phase: AnswerPhase;
  modelRepair: ModelRepairProgress | null;
}

interface StreamOptions {
  url: string;
  resumeUrl?: string;
  unavailableMessage: string;
  interruptedMessage: string;
}

const emptyView: AnswerView = {
  phase: 'idle', controller: null, rawText: '', version: 0, recovery: null, modelRepair: null, entries: [], error: null,
};

function post(url: string, payload: object, signal: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

export function useAnswerStream<Request extends { answerId: string }>({
  url, resumeUrl, unavailableMessage, interruptedMessage,
}: StreamOptions) {
  const [view, setView] = useState(emptyView);
  const active = useRef<Session | null>(null);

  function release() {
    const session = active.current;
    active.current = null;
    session?.transport.abort();
    session?.controller.dispose();
  }

  useEffect(() => release, []);

  function update(session: Session, entry?: MessageEntry, error: string | null = null,
    committed?: Pick<AnswerView, 'version' | 'recovery'>) {
    const { phase, controller, modelRepair } = session;
    setView((current) => current.controller === controller ? {
      ...current,
      ...committed,
      phase,
      modelRepair,
      entries: entry ? [...current.entries, entry] : current.entries,
      error,
    } : current);
  }

  function listening(session: Session) {
    return active.current === session && !session.transport.signal.aborted;
  }

  function finish(session: Session, phase: AnswerPhase, entry?: MessageEntry, error?: string) {
    if (!listening(session)) return;
    const { modelRepair } = session;
    if (modelRepair?.status === 'pending' || modelRepair?.status === 'candidate') {
      session.modelRepair = phase === 'cancelled' ? null : {
        ...modelRepair, status: 'failed', elapsedMs: modelRepair.status === 'candidate' ? modelRepair.elapsedMs : undefined,
      };
    }
    session.phase = phase;
    session.transport.abort();
    update(session, entry, error);
  }

  async function consume(session: Session, request: RequestOptions<Request>) {
    const { controller, transport: { signal } } = session;
    const { answerId } = controller;
    const live = 'mode' in request && request.mode === 'live';
    const encoder = new TextEncoder();
    let rawText = '';
    let sourceBytes = 0;
    let endsWithHighSurrogate = false;
    let started = false;
    let phaseOnError: AnswerPhase = 'interrupted';
    let pending: { version: number; recovery: AnswerRecovery } | undefined;
    let receivedCandidate = false;

    try {
      const response = await post(url, { ...request, answerId }, signal);
      if (!response.ok && !resumeUrl) phaseOnError = 'failed';
      for await (const message of readStreamMessages(response, answerId, unavailableMessage)) {
        if (!listening(session)) return;
        if (message.type === 'answer.start' ? started : !started) throw new StreamReadError('流消息顺序无效。');
        if (pending && (message.type !== 'program.snapshot' || message.program.version !== pending.version)) {
          throw new StreamReadError('修复记录与程序快照不匹配。');
        }
        if (session.modelRepair?.status === 'candidate' && !pending && message.type !== 'repair.records') {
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
            sourceBytes += encoder.encode(delta).length;
            // 两段各自编码的替换字符占 6 字节，拼合后是 4 字节的一个码点。
            if (endsWithHighSurrogate && /^[\uDC00-\uDFFF]/u.test(delta)) sourceBytes -= 2;
            endsWithHighSurrogate = /[\uD800-\uDBFF]$/u.test(delta);
            if (sourceBytes > maxModelSourceBytes) throw new StreamReadError('模型原文超过大小限制。');
            // 原文只属于当前用户提交的这次回答，不复制到消息日志。
            rawText += delta;
            const receivedText = rawText;
            setView(current => current.controller === controller
              ? { ...current, rawText: receivedText }
              : current);
            break;
          }
          case 'repair.records': {
            if (!live) throw new StreamReadError('当前来源不接受模型修复记录。');
            const { version, repairs } = message;
            if (version <= controller.getSnapshot().version) throw new StreamReadError('修复记录对应的版本已过期。');
            if (!receivedCandidate && repairs.some(({ method }) => method === 'model')) {
              throw new StreamReadError('模型修复记录缺少对应候选。');
            }
            try {
              const effectiveText = applyRepairRecords(rawText, repairs);
              pending = { version, recovery: { effectiveText, repairs } };
            } catch {
              throw new StreamReadError('修复记录中的原文区间无效。');
            }
            break;
          }
          case 'repair.status': {
            if (!live) throw new StreamReadError('当前来源不接受模型修复状态。');
            const { status, count, elapsedMs, inputTokens, outputTokens } = message;
            const previous = session.modelRepair;
            if (status === 'pending' ? previous !== null : previous?.status !== 'pending' || count > previous.count) {
              throw new StreamReadError('模型修复状态顺序无效。');
            }
            receivedCandidate = status === 'candidate';
            session.modelRepair = { status, count, elapsedMs, inputTokens, outputTokens };
            update(session);
            break;
          }
          case 'program.snapshot': {
            const { version } = message.program;
            const repair = receivedCandidate ? session.modelRepair : null;
            if (repair && version > controller.getSnapshot().version &&
                pending?.recovery.repairs.filter(({ method }) => method === 'model').length !== repair.count) {
              throw new StreamReadError('模型修复候选与程序快照不匹配。');
            }
            const result = await controller.apply(message.program, signal);
            if (!listening(session)) return;
            if (repair && result.status === 'committed') session.modelRepair = { ...repair, status: 'applied' };
            if (repair && result.status === 'rejected' && repair.status !== 'applied') {
              session.modelRepair = { ...repair, status: 'rejected' };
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
            finish(session, 'complete', { type: message.type });
            return;
          case 'answer.error': {
            const tree = controller.getSnapshot().tree;
            const hasPreview = tree !== null && (tree.children === undefined || tree.children.length > 0);
            const partial = message.partial && hasPreview;
            const reason = message.partial && !hasPreview ? '模型未返回可显示的内容。' : message.message;
            finish(session, partial ? 'partial' : 'failed', { type: message.type }, reason);
            return;
          }
        }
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
    const session: Session = {
      controller: new RuntimeController(answerId, new WorkerEngine()),
      transport: new AbortController(),
      phase: 'running',
      modelRepair: null,
    };
    active.current = session;
    setView({ ...emptyView, phase: session.phase, controller: session.controller });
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
