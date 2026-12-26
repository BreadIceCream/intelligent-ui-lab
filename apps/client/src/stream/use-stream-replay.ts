import type { ReplayRequest, StreamMessage } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';
import { useEffect, useRef, useState } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { readStreamMessages } from './read-stream';

export type ReplayPhase = 'idle' | 'running' | 'paused' | 'complete' | 'cancelled' | 'interrupted' | 'failed';

interface MessageEntry {
  type: StreamMessage['type'];
  version?: number;
  result?: RuntimeResult['status'];
  detail?: string;
}

interface ReplayView {
  phase: ReplayPhase;
  controller: RuntimeController | null;
  entries: readonly MessageEntry[];
  error: string | null;
}

interface Session {
  controller: RuntimeController;
  transport: AbortController;
  phase: ReplayPhase;
}

const emptyView: ReplayView = { phase: 'idle', controller: null, entries: [], error: null };

function post(url: string, payload: object, signal: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

export function useStreamReplay() {
  const [view, setView] = useState(emptyView);
  const active = useRef<Session | null>(null);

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

  function finish(session: Session, phase: ReplayPhase, entry?: MessageEntry, error?: string) {
    if (!listening(session)) return;
    session.phase = phase;
    session.transport.abort();
    update(session, entry, error);
  }

  async function consume(session: Session, request: ReplayRequest) {
    const { controller, transport: { signal } } = session;
    let started = false;

    try {
      const response = await post('/api/replay', request, signal);
      for await (const message of readStreamMessages(response, request.answerId)) {
        if (!listening(session)) return;
        if (message.type === 'answer.start' ? started : !started) throw new Error('流消息顺序无效。');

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
      finish(session, 'interrupted', undefined, '连接在回放完成前中断。');
    } catch (error) {
      finish(session, 'interrupted', undefined, error instanceof Error ? error.message : '回放连接中断。');
    }
  }

  function start(options: Pick<ReplayRequest, 'scenario' | 'mode'>) {
    if (active.current && listening(active.current)) return;
    release();

    const answerId = crypto.randomUUID();
    const session: Session = {
      controller: new RuntimeController(answerId, new WorkerEngine()),
      transport: new AbortController(),
      phase: 'running',
    };
    active.current = session;
    setView({ ...emptyView, phase: session.phase, controller: session.controller });
    void consume(session, { answerId, ...options });
  }

  async function resume() {
    const session = active.current;
    if (!session || session.phase !== 'paused' || !listening(session)) return;
    session.phase = 'running';
    update(session);

    try {
      const response = await post('/api/resume', { answerId: session.controller.answerId }, session.transport.signal);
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
