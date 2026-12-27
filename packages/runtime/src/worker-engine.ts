import {
  EngineError, type CollectionOutputKinds, type EngineErrorCode, type ExecutionEngine, type OutputValues, type Values,
} from './engine';
import { readOutputValues, readPackedOutputs } from './output-values';
import { readReply, readRequest, type WorkerRequest } from './worker-messages';

export type WorkerTransport = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: WorkerRequest): void;
  terminate(): void;
};

export type WorkerEngineOptions = {
  workerFactory?: () => WorkerTransport;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type Timer = ReturnType<typeof setTimeout>;
type Request = {
  message: WorkerRequest;
  resolve: (values: OutputValues) => void;
  reject: (error: EngineError) => void;
};
type Session = {
  worker: WorkerTransport;
  ready: boolean;
  startupTimer?: Timer;
  active?: Request & { timer: Timer };
  queue: Request[];
  lastSentId: number;
};

const workerEvaluators = new WeakMap<ExecutionEngine, ExecutionEngine['evaluate']>();

function createWorker(): WorkerTransport {
  return new Worker(new URL('./worker-entry.ts', import.meta.url), { type: 'module' });
}

export class WorkerEngine implements ExecutionEngine {
  private readonly makeWorker: () => WorkerTransport;
  private readonly startupTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private session?: Session;
  private disposed = false;
  private lastRequestId = 0;

  constructor({ workerFactory = createWorker, startupTimeoutMs = 5000, requestTimeoutMs = 1000 }: WorkerEngineOptions = {}) {
    this.makeWorker = workerFactory;
    this.startupTimeoutMs = startupTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    workerEvaluators.set(this, nativeWorkerEvaluate.bind(this));
  }

  evaluate(
    source: string, state: Readonly<Values>, outputs: readonly string[], collections?: CollectionOutputKinds,
  ): Promise<OutputValues> {
    if (this.disposed) return Promise.reject(new EngineError('disposed'));
    const message = readRequest({
      type: 'evaluate', id: this.lastRequestId + 1, source, state, outputs,
      ...(collections === undefined ? {} : { collections }),
    });
    if (message === undefined) return Promise.reject(new EngineError('worker'));
    // 发送给传输层的验证契约也用于接收回包，保证它在排队和等待期间固定。
    Object.freeze(message.outputs);
    if (message.collections) Object.freeze(message.collections);
    Object.freeze(message);
    this.lastRequestId = message.id;

    let session: Session;
    try {
      session = this.session ?? this.#start();
    } catch {
      return Promise.reject(new EngineError('startup'));
    }
    return new Promise((resolve, reject) => {
      session.queue.push({ message, resolve, reject });
      this.#sendNext(session);
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.session !== undefined) this.#retire(this.session, 'disposed');
  }

  #start(): Session {
    const worker = this.makeWorker();
    const session: Session = { worker, ready: false, queue: [], lastSentId: 0 };
    this.session = session;
    worker.onmessage = ({ data }) => this.#receive(session, data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.#retire(session, session.ready ? 'worker' : 'startup');
    };
    worker.onmessageerror = () => this.#retire(session, 'worker');
    session.startupTimer = setTimeout(() => {
      if (!session.ready) this.#retire(session, 'startup');
    }, this.startupTimeoutMs);
    return session;
  }

  #sendNext(session: Session): void {
    if (this.session !== session || !session.ready || session.active !== undefined) return;
    const request = session.queue.shift();
    if (request === undefined) return;

    const timer = setTimeout(() => {
      if (session.active?.message.id === request.message.id) this.#retire(session, 'timeout');
    }, this.requestTimeoutMs);
    session.active = { ...request, timer };
    session.lastSentId = request.message.id;
    try {
      session.worker.postMessage(request.message);
    } catch {
      this.#retire(session, 'worker');
    }
  }

  #receive(session: Session, data: unknown): void {
    if (this.session !== session) return;
    const reply = readReply(data);
    if (reply === undefined) {
      this.#retire(session, 'worker');
      return;
    }
    if (reply.type === 'ready' && !session.ready) {
      clearTimeout(session.startupTimer);
      session.startupTimer = undefined;
      session.ready = true;
      this.#sendNext(session);
      return;
    }
    if (reply.type === 'fault') {
      this.#retire(session, session.ready ? 'worker' : reply.code);
      return;
    }
    if (!session.ready || reply.type === 'ready') {
      this.#retire(session, 'worker');
      return;
    }

    const { active } = session;
    if (active?.message.id !== reply.id) {
      // 已处理请求的重复回复不应影响当前请求。
      if (reply.id > session.lastSentId) this.#retire(session, 'worker');
      return;
    }

    if (reply.type === 'error' && (
      reply.code === 'timeout' || reply.code === 'worker' || reply.code === 'startup' || reply.code === 'disposed'
    )) {
      this.#retire(session, reply.code);
      return;
    }

    if (reply.type === 'error') {
      active.reject(new EngineError(reply.code));
    } else {
      const { outputs, collections } = active.message;
      const result = reply.type === 'packed'
        ? readPackedOutputs(reply.json, outputs, collections)
        : readOutputValues(reply.values, outputs, collections);
      if (!result.ok) {
        this.#retire(session, 'worker');
        return;
      }
      active.resolve(result.outputs);
    }
    clearTimeout(active.timer);
    session.active = undefined;
    this.#sendNext(session);
  }

  #retire(session: Session, code: EngineErrorCode): void {
    if (this.session !== session) return;
    this.session = undefined;
    clearTimeout(session.startupTimer);
    clearTimeout(session.active?.timer);
    session.worker.onmessage = null;
    session.worker.onerror = null;
    session.worker.onmessageerror = null;
    try {
      session.worker.terminate();
    } catch {
      // 即使传输层终止失败，仍要结清该会话的请求。
    }

    const error = new EngineError(code);
    session.active?.reject(error);
    session.active = undefined;
    for (const request of session.queue.splice(0)) request.reject(error);
  }
}

const nativeWorkerEvaluate = WorkerEngine.prototype.evaluate;

/** 只重用本模块实例发起的本次已核验回包。覆写或借用 evaluate 的调用由宿主复核。 */
export function getVerifiedWorkerEvaluator(engine: ExecutionEngine, evaluate: ExecutionEngine['evaluate']) {
  return evaluate === nativeWorkerEvaluate ? workerEvaluators.get(engine) : undefined;
}
