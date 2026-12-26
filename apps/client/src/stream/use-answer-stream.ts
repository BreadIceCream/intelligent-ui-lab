import type { StreamMessage } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { readStreamMessages, StreamReadError } from './read-stream';

export type AnswerPhase = 'idle' | 'running' | 'paused' | 'complete' | 'cancelled' | 'interrupted' | 'failed';

type RequestOptions<Request> = Request extends { answerId: string } ? Omit<Request, 'answerId'> : never;

interface MessageEntry {
  type: StreamMessage['type'];
  version?: number;
  result?: RuntimeResult['status'];
  detail?: string;
}

interface AnswerView {
  phase: AnswerPhase;
  controller: RuntimeController | null;
  entries: readonly MessageEntry[];
  error: string | null;
}

interface Session {
  controller: RuntimeController;
  transport: AbortController;
  phase: AnswerPhase;
}

interface StreamOptions {
  url: string;
  resumeUrl?: string;
  unavailableMessage: string;
  interruptedMessage: string;
}

const emptyView: AnswerView = { phase: 'idle', controller: null, entries: [], error: null };
const initialSnapshot = { version: 0 };
const getInitialSnapshot = () => initialSnapshot;
const idleSubscription = () => () => {};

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
  const { version } = useSyncExternalStore<{ version: number }>(
    view.controller?.subscribe ?? idleSubscription,
    view.controller?.getSnapshot ?? getInitialSnapshot,
    getInitialSnapshot,
  );

  function release() {
    const session = active.current;
    active.current = null;
    session?.transport.abort();
    session?.controller.dispose();
  }

  useEffect(() => release, []);

  function update(session: Session, entry?: MessageEntry, error: string | null = null) {
    const { phase, controller } = session;
    setView((current) => current.controller === controller ? {
      phase,
      controller,
      entries: entry ? [...current.entries, entry] : current.entries,
      error,
    } : current);
  }

  function listening(session: Session) {
    return active.current === session && !session.transport.signal.aborted;
  }

  function finish(session: Session, phase: AnswerPhase, entry?: MessageEntry, error?: string) {
    if (!listening(session)) return;
    session.phase = phase;
    session.transport.abort();
    update(session, entry, error);
  }

  async function consume(session: Session, request: RequestOptions<Request>) {
    const { controller, transport: { signal } } = session;
    const { answerId } = controller;
    let started = false;
    let phaseOnError: AnswerPhase = 'interrupted';

    try {
      const response = await post(url, { ...request, answerId }, signal);
      if (!response.ok && !resumeUrl) phaseOnError = 'failed';
      for await (const message of readStreamMessages(response, answerId, unavailableMessage)) {
        if (!listening(session)) return;
        if (message.type === 'answer.start' ? started : !started) throw new StreamReadError('流消息顺序无效。');

        switch (message.type) {
          case 'answer.start':
            started = true;
            update(session, { type: message.type });
            break;
          case 'program.snapshot': {
            const result = await controller.apply(message.program, signal);
            if (!listening(session)) return;
            const detail = result.status === 'rejected'
              ? `${result.diagnostic.phase} ${result.diagnostic.path} ${result.diagnostic.message}`
              : undefined;
            update(session, { type: message.type, version: message.program.version, result: result.status, detail });
            break;
          }
          case 'diagnostic':
            update(session, { type: message.type, detail: `${message.stage} · 第 ${message.line} 行：${message.message}` });
            break;
          case 'answer.paused':
            if (!resumeUrl) throw new StreamReadError('流消息顺序无效。');
            session.phase = 'paused';
            update(session, { type: message.type });
            break;
          case 'answer.complete':
            finish(session, 'complete', { type: message.type });
            return;
          case 'answer.error':
            finish(session, 'failed', { type: message.type }, message.message);
            return;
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

  return { ...view, version, start, resume, cancel };
}
