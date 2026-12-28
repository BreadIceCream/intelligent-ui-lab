import type { CompileResult } from '@iui/compiler';
import type { ModelRequest, ProgramSnapshot, StreamMessage } from '@iui/protocol';
import type { ModelConfig } from '../config';
import type { ModelUsage } from '../provider';
import { RepairProviderError, requestRepair } from './provider';
import { RepairSession } from './session';

type Progress = Extract<StreamMessage, { type: 'repair.status' }>;
type Write = () => Promise<void>;

/** 只有更新编译状态和发送 SSE 需要互斥。两个上游请求可同时推进。 */
export class RepairCoordinator {
  readonly session: RepairSession;
  #tail: Promise<void> = Promise.resolve();
  #job?: Promise<void>;
  #requests = 0;
  #halted = false;
  #closed = false;

  constructor(
    private readonly request: ModelRequest,
    private readonly config: ModelConfig | undefined,
    private readonly signal: AbortSignal,
    private readonly send: (message: Progress) => Promise<void>,
    private readonly latest: () => ProgramSnapshot | undefined,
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

  async compile(raw: string, final = false) {
    const result = this.session.compile(raw, final);
    await this.publish(result);
    await this.schedule();
  }

  private async schedule() {
    const settings = this.config;
    if (this.#job || this.#halted || this.#closed || this.signal.aborted ||
        this.request.mode !== 'live' || !settings?.enabled || !settings.repair ||
        !settings.apiKey || !settings.model || !this.session.incomplete) return;
    const config = settings.repair;
    if (this.#requests >= (config.maxRequests ?? 1)) return;
    const targets = this.session.targets(config.maxTargets);
    if (!targets.length) return;
    this.#requests++;
    const count = targets.length;
    const start = performance.now();
    const status = (status: Progress['status'], n: number, usage?: ModelUsage) => this.send({
      schemaVersion: 1, type: 'repair.status', answerId: this.request.answerId, status, count: n,
      elapsedMs: Math.round(performance.now() - start),
      ...(usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }),
    });
    await status('pending', count);
    this.signal.throwIfAborted();
    const timeout = config.timeoutMs === undefined ? undefined : AbortSignal.timeout(config.timeoutMs);
    const cancel = timeout ? AbortSignal.any([this.signal, timeout]) : this.signal;
    // 不在当前写入任务里等待网络。上游暂停时，修复完成也能独立发出下一版。
    const run = async () => {
      let response;
      try {
        response = await requestRepair(config, settings.apiKey, this.request.question, targets.map(t => t.input), cancel);
        cancel.throwIfAborted();
      } catch (error) {
        if (this.signal.aborted || this.#closed) return;
        const failure = error instanceof RepairProviderError ? error : undefined;
        const reason = timeout?.aborted || failure?.kind === 'timeout' ? 'timeout'
          : failure && ['invalidOutput', 'invalidInput', 'refused', 'incomplete'].includes(failure.kind) ? 'rejected' : 'failed';
        return this.enqueue(async () => {
          if (reason !== 'rejected') this.#halted = true;
          await status(reason, count, failure?.usage);
        });
      }
      await this.enqueue(async () => {
        const candidate = this.session.accept(targets, response.repairs, this.latest());
        if (!candidate) return status('rejected', count, response.usage);
        // 暂停发布期间到达的 JSX 可能有独立诊断。候选、记录、快照必须连续送达。
        const { diagnostics, ...program } = candidate.result;
        if (diagnostics?.length) await this.publish({ diagnostics });
        await status('candidate', candidate.count, response.usage);
        await this.publish(program, true);
      });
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
    while (this.#job) await this.#job;
    await this.#tail;
  }

  async close() {
    this.#closed = true;
    await this.#tail.catch(() => {});
  }
}
