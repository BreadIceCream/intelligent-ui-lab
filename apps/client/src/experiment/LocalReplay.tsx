import { applyRepairRecords, type RepairRecord } from '@iui/protocol';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { ModelRuntimeFeedback } from '../model/ModelRuntimeFeedback';
import { maxExperimentBytes, type ExperimentRecord } from './types';

function replaySource(record: ExperimentRecord) {
  let rawText = '';
  let version = 0;
  let repairs: readonly RepairRecord[] = [];
  let pending: readonly RepairRecord[] = [];
  for (const step of record.steps) {
    if (step.kind !== 'stream') continue;
    const { message, result } = step;
    if (message.type === 'model.delta') rawText += message.delta;
    if (message.type === 'repair.records') pending = message.repairs;
    if (message.type === 'program.snapshot') {
      if (result?.status === 'committed') {
        version = message.program.version;
        repairs = pending;
      }
      pending = [];
    }
  }
  const recovery = repairs.length ? { repairs, effectiveText: applyRepairRecords(rawText, repairs) } : null;
  return { rawText, recovery, version };
}

type Replay = ReturnType<typeof replaySource> & {
  id: number;
  record: ExperimentRecord;
  controller: RuntimeController;
  operations: number;
  mismatches: number;
};

export function useLocalReplay() {
  const [active, setActive] = useState<Replay | null>(null);
  const [status, setStatus] = useState<'loading' | null | { error: string }>(null);
  const pending = useRef<AbortController | null>(null);
  const current = useRef<RuntimeController | null>(null);
  const sequence = useRef(0);

  function dispose() {
    pending.current?.abort();
    pending.current = null;
    current.current?.dispose();
    current.current = null;
  }
  useLayoutEffect(() => dispose, []);

  function dismiss() {
    pending.current?.abort();
    pending.current = null;
    setStatus(null);
  }

  async function load(file: File, onReady: () => void) {
    dismiss();
    if (file.size > maxExperimentBytes) {
      setStatus({ error: '文件超过 8 MiB，未导入。' });
      return;
    }
    const stop = new AbortController();
    pending.current = stop;
    setStatus('loading');
    let controller: RuntimeController | undefined;
    try {
      const [text, { parseExperiment, replayExperiment }] = await Promise.all([file.text(), import('./replay')]);
      stop.signal.throwIfAborted();
      const record = parseExperiment(text);
      controller = new RuntimeController(record.answerId, new WorkerEngine(), { recoverAppearance: true });
      const outcome = await replayExperiment(record, controller, stop.signal);
      stop.signal.throwIfAborted();
      const source = replaySource(record);
      // 只在新记录完整复算后替换上一次回放。原实验始终由回答流持有。
      current.current?.dispose();
      current.current = controller;
      setActive({ id: ++sequence.current, record, controller, ...outcome, ...source });
      setStatus(null);
      onReady();
    } catch {
      controller?.dispose();
      if (!stop.signal.aborted) setStatus({
        error: controller ? '回放未能完成。请检查程序、事件顺序和执行限制。' : '无法导入。请选择完整的本地回放文件，脱敏摘要无法回放。',
      });
    } finally {
      if (pending.current === stop) pending.current = null;
    }
  }

  function close() {
    dispose();
    setActive(null);
    setStatus(null);
  }

  return { active, status, load, close, dismiss };
}

export function ReplayAnswer({ replay, close }: { replay: Replay; close: () => void }) {
  const { controller, record, operations, mismatches } = replay;
  const Icon = mismatches ? CircleAlert : CircleCheck;
  return (
    <section className="model-answer" aria-label="本地回放" data-testid="experiment-replay">
      <header className="model-chat-bar">
        <div className="model-answer-heading">
          <span className="model-answer-label">本地回放</span>
          <span className="model-answer-label">{record.mode === 'live' ? '真实模式' : '离线模拟'}</span>
        </div>
        <button type="button" className="model-close replay-exit" onClick={close} aria-label="关闭回放">
          <X size={16} aria-hidden="true" />关闭回放
        </button>
      </header>
      <div className="model-scroll">
        <div className="model-messages">
          <p className="replay-notice" role="status" data-warning={mismatches > 0}>
            <Icon size={16} aria-hidden="true" />
            <span>回放完成 · 已复核 {operations} 次操作{mismatches ? `，${mismatches} 处与记录不一致` : '，未发现操作与状态差异'}</span>
          </p>
          <div className="model-preview" data-testid="replay-preview">
            {controller.getSnapshot().tree ? <RuntimeTree controller={controller} /> : <p>此记录没有可显示的程序。</p>}
          </div>
          <ModelRuntimeFeedback controller={controller} />
        </div>
      </div>
    </section>
  );
}
