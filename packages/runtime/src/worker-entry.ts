import { EngineError, isEngineErrorCode, type ExecutionEngine } from './engine';
import { createQuickJSEngine } from './quickjs';
import { matchesOutputs, readRequest, readWireValues, type WorkerReply, type WorkerRequest } from './worker-messages';

type WorkerScope = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(reply: WorkerReply): void;
};

const scope = globalThis as unknown as WorkerScope;
let engine: ExecutionEngine | undefined;
let busy = false;
let failed = false;
let lastRequestId = 0;

function fault(code: 'startup' | 'worker'): void {
  if (failed) return;
  failed = true;
  scope.postMessage({ type: 'fault', code });
}

async function evaluate(activeEngine: ExecutionEngine, request: WorkerRequest): Promise<void> {
  let reply: WorkerReply;
  try {
    const raw = await activeEngine.evaluate(request.source, request.state, request.outputs);
    const values = readWireValues(raw);
    reply = values !== undefined && matchesOutputs(values, request.outputs)
      ? { type: 'result', id: request.id, values }
      : { type: 'error', id: request.id, code: 'output' };
  } catch (error) {
    const code = error instanceof EngineError && isEngineErrorCode(error.code) ? error.code : 'execution';
    reply = { type: 'error', id: request.id, code };
  }

  busy = false;
  if (!failed) scope.postMessage(reply);
}

scope.onmessage = ({ data }) => {
  if (failed) return;
  const request = readRequest(data);
  if (engine === undefined || busy || request === undefined || request.id <= lastRequestId) {
    fault('worker');
    return;
  }

  lastRequestId = request.id;
  busy = true;
  void evaluate(engine, request);
};
scope.onmessageerror = () => fault('worker');

void createQuickJSEngine().then((loaded) => {
  if (failed) {
    loaded.dispose();
    return;
  }
  engine = loaded;
  scope.postMessage({ type: 'ready' });
}, () => fault('startup'));
