import type { Diagnostic, ProgramSnapshot } from '@iui/protocol';
import type { RuntimeController } from '@iui/runtime';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

interface ProgramSession {
  active?: RuntimeController;
  pending?: { abortController: AbortController; controller?: RuntimeController };
}

type PreviewResult = { ok: true } | { ok: false; diagnostic: Diagnostic };

function cancelPending(session: ProgramSession) {
  session.pending?.abortController.abort();
  session.pending?.controller?.dispose();
  session.pending = undefined;
}

function dispose(session: ProgramSession) {
  cancelPending(session);
  session.active?.dispose();
  session.active = undefined;
}

function noSubscription() {
  return () => {};
}

function noSnapshot() {
  return null;
}

export function useProgramPreview() {
  const [controller, setController] = useState<RuntimeController>();
  const [loading, setLoading] = useState(false);
  const session = useRef<ProgramSession>({}).current;
  const snapshot = useSyncExternalStore(controller?.subscribe ?? noSubscription, controller?.getSnapshot ?? noSnapshot);
  useEffect(() => () => dispose(session), [session]);

  function cancel() {
    cancelPending(session);
    setLoading(false);
  }

  function clear() {
    dispose(session);
    setController(undefined);
    setLoading(false);
  }

  async function run(program: ProgramSnapshot, onSettled: (result: PreviewResult) => void) {
    cancelPending(session);
    const pending: NonNullable<ProgramSession['pending']> = { abortController: new AbortController() };
    const { signal } = pending.abortController;
    session.pending = pending;
    setLoading(true);
    try {
      const { RuntimeController, WorkerEngine } = await import('../runtime-engine');
      if (signal.aborted) return;
      const candidate = new RuntimeController(program.answerId, new WorkerEngine());
      pending.controller = candidate;
      const result = await candidate.apply(program, signal);
      if (signal.aborted || result.status === 'ignored') return;
      if (result.status === 'rejected') {
        onSettled({ ok: false, diagnostic: result.diagnostic });
        return;
      }

      session.active?.dispose();
      session.active = candidate;
      pending.controller = undefined;
      setController(candidate);
      onSettled({ ok: true });
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : '无法启动预览程序。';
      onSettled({ ok: false, diagnostic: { path: '$.source', message } });
    } finally {
      if (!signal.aborted) {
        pending.controller?.dispose();
        session.pending = undefined;
        setLoading(false);
      }
    }
  }

  return { controller, snapshot, loading, run, cancel, clear };
}
