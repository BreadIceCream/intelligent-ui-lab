import type { ExecutionEngine } from '@iui/runtime';
import { createQuickJSEngine } from '../../../../packages/runtime/src/quickjs';

const engine = await createQuickJSEngine();

/** Runs the Worker payload in the same sandbox when jsdom has no Worker. */
export class QuickJSTestWorker implements ExecutionEngine {
  private disposed = false;

  async evaluate(...args: Parameters<ExecutionEngine['evaluate']>) {
    if (this.disposed) throw new Error('Test Worker was disposed');
    return engine.evaluate(...args);
  }

  dispose() {
    this.disposed = true;
  }
}
