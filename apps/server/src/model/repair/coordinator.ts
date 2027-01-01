import type { CompileResult } from '@iui/compiler';
import { isModelId, type ModelRequest, type ProgramSnapshot, type StreamMessage } from '@iui/protocol';
import type { ModelConfig } from '../config';
import type { ModelUsage } from '../provider';
import { canRequestRepair, RepairProviderError, requestRepair } from './provider';
import { RepairSession } from './session';

type Progress = Extract<StreamMessage, { type: 'repair.status' }>;
type Decision = Extract<StreamMessage, { type: 'repair.decision' }>;
type Write = () => Promise<void>;

// 取消既通知传输层，也结束本地等待，即使远端不再返回。迟到结果没有发布入口。
async function receiveWhileActive<T>(reply: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([reply, aborted]); }
  finally { signal.removeEventListener('abort', stop); }
}

/** 一轮最多有一个在途修复。仅计主流收尾后的请求区间，不计编译、候选等待或 SSE 写入。 */
export class RepairTiming {
  #mainEnd?: number;
  #wait?: number;

  endMain(at: number) {
    this.#mainEnd ??= at;
  }

  receipt(start: number, end: number) {
    const elapsed = Math.max(0, Math.round(end - start));
    const overlap = this.#mainEnd === undefined ? 0 : Math.max(0, end - Math.max(start, this.#mainEnd));
    this.#wait = (this.#wait ?? 0) + Math.round(overlap);
    return elapsed;
  }

  get waitMs() {
    return this.#mainEnd === undefined ? undefined : this.#wait;
  }
}

/** 只有更新编译状态和发送 SSE 需要互斥。两个上游请求可同时推进。 */
export class RepairCoordinator {
  readonly session: RepairSession;
  readonly timing = new RepairTiming();
  #tail: Promise<void> = Promise.resolve();
  #job?: Promise<void>;
  #resume?: Write;
  #unreported?: Progress;
  #requests = 0;
  #published?: ProgramSnapshot;
  #halted = false;
  #closed = false;
  readonly #stopRepairs = new AbortController();

  constructor(
    private readonly request: ModelRequest,
    private readonly config: ModelConfig | undefined,
    private readonly signal: AbortSignal,
    private readonly send: (message: Progress | Decision) => Promise<void>,
    private readonly publish: (result: CompileResult, repairCandidate?: boolean) => Promise<void>,
  ) {
    this.session = new RepairSession(request);
  }

  enqueue(write: Write) {
    this.#tail = this.#tail.then(() => {
      this.signal.throwIfAborted();
      if (!this.#closed) return write();
    });
    return this.#tail;
  }

  // 只保留编译器产物。传输层重编号、JSON 往返和客户端试算都会丢失编译期分析。
  async #publish(result: CompileResult, candidate = false) {
    await this.publish(result, candidate);
    if (result.snapshot) this.#published = result.snapshot;
  }

  async compile(raw: string, final = false) {
    const result = this.session.compile(raw, final);
    await this.#publish(result);
    if (this.#resume && this.session.canResume) {
      const resume = this.#resume;
      this.#resume = undefined;
      await resume();
    }
    await this.schedule();
  }

  private async flushDecisions() {
    for (const decision of this.session.takeDecisions()) {
      this.signal.throwIfAborted();
      await this.send({ schemaVersion: 1, type: 'repair.decision', answerId: this.request.answerId, ...decision });
    }
  }

  private async schedule() {
    const settings = this.config;
    if (this.#job || this.#resume || this.#closed || this.signal.aborted || this.request.mode !== 'live' ||
        !settings?.enabled || !this.session.incomplete) return;
    const config = settings.repair;
    const skip = !config ? 'disabled'
      : this.#halted || !settings.apiKey || !settings.model ? 'unavailable'
        : this.#requests >= (config.maxRequests ?? 1) ? 'budget' : undefined;
    const targets = this.session.targets(config?.maxTargets ?? 1, skip,
      config && !this.#halted ? group => canRequestRepair(config, settings.apiKey, this.request.question, group.map(t => t.input)) : undefined);
    await this.flushDecisions();
    if (!config || !targets.length) return;
    this.#requests++;
    const count = targets.length;
    const pending = { schemaVersion: 1, type: 'repair.status', answerId: this.request.answerId,
      status: 'pending', count, elapsedMs: 0 } as const;
    await this.send(isModelId(config.model) ? { ...pending, model: config.model } : pending);
    this.signal.throwIfAborted();
    const timeout = config.timeoutMs === undefined ? undefined : AbortSignal.timeout(config.timeoutMs);
    const signals = [this.signal, this.#stopRepairs.signal];
    if (timeout) signals.push(timeout);
    const cancel = AbortSignal.any(signals);
    // 不在当前写入任务里等待网络。上游暂停时，修复完成也能独立发出下一版。
    const run = async () => {
      const start = performance.now();
      // 收到上游回执就固定耗时与用量。等待视图时即使主流失败，仍能归还已知用量。
      const received = (usage?: ModelUsage) => {
        const receipt: Progress = {
          ...pending, status: 'failed', elapsedMs: this.timing.receipt(start, performance.now()),
          ...(usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }),
        };
        // 请求终止就有耗时，是否收到 Token 用量不影响这份记录。
        this.#unreported = receipt;
        return async (status: Exclude<Progress['status'], 'pending'>, n = count) => {
          await this.send({ ...receipt, status, count: n });
          this.#unreported = undefined;
        };
      };
      let response;
      try {
        const reply = requestRepair(config, settings.apiKey, this.request.question, targets.map(t => t.input), cancel);
        response = await receiveWhileActive(reply, cancel);
        cancel.throwIfAborted();
      } catch (error) {
        const failure = error instanceof RepairProviderError ? error : undefined;
        const settle = received(failure?.usage ?? response?.usage);
        if (this.signal.aborted || this.#closed) return;
        const stale = this.#stopRepairs.signal.aborted;
        const unsupported = failure?.kind === 'unsupportedEffort';
        const reason = stale ? 'rejected' : timeout?.aborted || failure?.kind === 'timeout' ? 'timeout'
          : unsupported || failure && ['invalidOutput', 'invalidInput', 'refused', 'incomplete'].includes(failure.kind) ? 'rejected' : 'failed';
        return this.enqueue(async () => {
          if (reason !== 'rejected' || unsupported) this.#halted = true;
          if (reason === 'rejected') {
            const decision = stale ? 'stale' : unsupported ? 'unsupported-effort' : failure?.kind === 'refused' ? 'declined' : 'invalid-edit';
            for (const target of targets) {
              this.session.report(target, decision);
            }
            await this.flushDecisions();
          }
          await settle(reason);
        });
      }
      const settle = received(response.usage);
      const review = async () => {
        const candidate = this.session.accept(targets, response.repairs, this.#published);
        await this.flushDecisions();
        if (this.session.awaitingView) {
          // 已收到回执的批次不重发。主流继续，直到下个可复核边界或收尾。
          this.#resume = review;
          return;
        }
        if (!candidate) return settle('rejected');
        // 暂停发布期间到达的 JSX 可能有独立诊断。候选、记录、快照必须连续送达。
        const { diagnostics, ...program } = candidate.result;
        if (diagnostics?.length) await this.publish({ diagnostics });
        await settle('candidate', candidate.count);
        await this.#publish(program, true);
      };
      await this.enqueue(review);
    };
    this.#job = run().then(() => this.enqueue(async () => {
      // 前一批耗时期间可能已有其他目标闭合，按最新前缀继续，保持最多一批在途。
      this.#job = undefined;
      await this.schedule();
    }));
    // SSE 写失败由同一条队列和 drain 传播；在主流暂停期间也需挂接拒绝处理器。
    void this.#job.catch(() => {});
  }

  async drain() {
    // 主生成结束前可正常接收已付费回执。不能再提交时，不让旧请求拖到整轮超时。
    if (this.session.publicationClosed) this.#stopRepairs.abort();
    while (this.#job) await this.#job;
    await this.#tail;
  }

  async close() {
    this.#closed = true;
    this.#stopRepairs.abort();
    this.#resume = undefined;
    await this.#tail.catch(() => {});
    // receiveWhileActive 已被本地取消。等它记下中止时间，不等待上游迟到的响应。
    await this.#job?.catch(() => {});
    const receipt = this.#unreported;
    this.#unreported = undefined;
    return receipt;
  }
}
