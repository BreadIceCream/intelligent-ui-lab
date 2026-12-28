import { CircleAlert, CircleCheck, Clock3, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { ExperimentInspector } from './ExperimentInspector';
import { maxExperimentBytes, type ExperimentRecord } from './types';
import './replay-dialog.css';

type ReplayState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'complete'; record: ExperimentRecord; controller: RuntimeController; operations: number; mismatches: number };

export function ReplayDialog({ file, close }: { file: File; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<ReplayState>({ phase: 'loading' });

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const stop = new AbortController();
    let controller: RuntimeController | undefined;
    async function load() {
      if (file.size > maxExperimentBytes) {
        setResult({ phase: 'error', message: '文件超过 8 MiB，未导入。' });
        return;
      }
      let record: ExperimentRecord | undefined;
      try {
        const [text, { parseExperiment, replayExperiment }] = await Promise.all([file.text(), import('./replay')]);
        if (stop.signal.aborted) return;
        record = parseExperiment(text);
        controller = new RuntimeController(record.answerId, new WorkerEngine(), { recoverAppearance: true });
        const outcome = await replayExperiment(record, controller, stop.signal);
        if (!stop.signal.aborted) setResult({ phase: 'complete', record, controller, ...outcome });
      } catch {
        controller?.dispose();
        if (!stop.signal.aborted) setResult({
          phase: 'error',
          message: record ? '回放未能完成。请检查程序、事件顺序和执行限制。' : '无法导入。请选择完整、未被修改的本地回放文件，脱敏摘要无法回放。',
        });
      }
    }
    void load();
    return () => {
      stop.abort();
      controller?.dispose();
      element.close();
    };
  }, [file]);

  return (
    <dialog ref={dialog} className="experiment-replay" data-testid="experiment-replay"
      aria-labelledby="replay-title" onCancel={close}>
      <header>
        <h2 id="replay-title">本地回放</h2>
        <button type="button" aria-label="关闭回放" className="model-close experiment-replay-close" onClick={close}>
          <X size={19} aria-hidden="true" />
        </button>
      </header>
      {result.phase === 'error' && (
        <p role="alert" className="experiment-replay-status" data-state="error" data-testid="replay-error">
          <CircleAlert size={18} aria-hidden="true" /><span>{result.message}</span>
        </p>
      )}
      {result.phase === 'loading' && (
        <p role="status" className="experiment-replay-status">
          <Clock3 size={18} aria-hidden="true" /><span>正在离线回放…</span>
        </p>
      )}
      {result.phase === 'complete' && (
        <>
          <p role="status" className="experiment-replay-status" data-state={result.mismatches ? 'warning' : 'complete'}>
            {result.mismatches ? <CircleAlert size={18} aria-hidden="true" /> : <CircleCheck size={18} aria-hidden="true" />}
            <span>回放完成 · 已复核 {result.operations} 次操作
              {result.mismatches ? `，${result.mismatches} 处与记录不一致` : '，未发现操作与状态差异'}</span>
          </p>
          <div className="experiment-replay-body">
            <section aria-label="回放结果" data-testid="replay-preview">
              <h3>回放结果</h3>
              {result.controller.getSnapshot().tree
                ? <RuntimeTree controller={result.controller} />
                : <p>此记录没有可显示的程序。</p>}
            </section>
            <ExperimentInspector record={result.record} readOnly />
          </div>
        </>
      )}
    </dialog>
  );
}
