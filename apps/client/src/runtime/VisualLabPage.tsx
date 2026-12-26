import { useEffect, useState, useSyncExternalStore } from 'react';
import snapshot from '../../../../fixtures/evaluation.json';
import source from '../../../../fixtures/evaluation.md?raw';
import { RuntimeController, WorkerEngine } from '../runtime-engine';
import { RuntimeTree } from './RuntimeTree';
import './visual-lab.css';

function LabPreview({ controller }: { controller: RuntimeController }) {
  const { diagnostic, tree } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return <>
    {diagnostic && <p role="alert">{diagnostic.message}</p>}
    {!tree && !diagnostic && <p role="status">正在加载实验…</p>}
    <RuntimeTree controller={controller} />
  </>;
}

export function VisualLabPage() {
  const [controller, setController] = useState<RuntimeController>();
  useEffect(() => {
    const session = new RuntimeController(snapshot.answerId, new WorkerEngine());
    setController(session);
    void session.apply(snapshot);
    return () => session.dispose();
  }, []);

  return (
    <main className="visual-lab">
      {controller && <LabPreview controller={controller} />}
      <details>
        <summary>查看示例源码</summary>
        <pre><code>{source}</code></pre>
      </details>
    </main>
  );
}
