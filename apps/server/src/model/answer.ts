import { inspectPlan, safeDiagnosticMessage, type CompileDiagnostic, type CompileResult } from '@iui/compiler';
import { RepairCoordinator } from './repair/coordinator';
import { includesApiKey, maxModelSourceBytes, Utf8ByteCounter, type AnswerUsage, type ModelLookup, type ModelRequest, type ProgramSnapshot, type UINode } from '@iui/protocol';
import type { openSse } from '../sse';
import { readModelConfig } from './config';
import { ModelError, streamModel, type ModelOutputBoundary, type ModelUsage } from './provider';

class OutputError extends Error {}

// 只用于当前本机页面。疑似回显的凭据、请求、地址或堆栈一律用本地分类提示替代。
function providerDetail(raw: unknown, status: number | undefined, key: string, question: string, baseURL?: string) {
  if (typeof raw !== 'string' || raw.length > 8192) return;
  const text = raw.trim();
  if (!text || includesApiKey(key, [], text) || (baseURL && text.includes(new URL(baseURL).host)) ||
      (question.length >= 4 && text.includes(question)) ||
      /(?:authorization|bearer\s|sk-[\w-]{6,}|api[_ -]?key\s*[:=]|https?:\/\/|\n\s*at |traceback|<html|<!doctype|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e])/iu.test(text)) return;
  const prefix = status && status >= 400 && status <= 599 ? 'HTTP ' + status + ' · ' : '';
  return prefix + (text.length > 960 ? text.slice(0, 959) + '…' : text);
}

function isRenderable(node: UINode): boolean {
  if (node.type === 'Card' && node.props.title?.trim()) return true;
  if (node.children) return node.type === 'Disclosure' || node.children.some(isRenderable);
  return !('content' in node.props) || node.props.content.trim() !== '';
}

const mockTimeoutMs = 45_000;
const compileIntervalMs = 50;

// 细碎增量逐条转发。遇到潜在的 JSX / 围栏边界立即编译，其余片段按时间和长度合并。
export function shouldCompile(delta: string, pendingLength: number, elapsedMs: number): boolean {
  return /[>\r\n]/u.test(delta) || pendingLength >= 128 || elapsedMs >= compileIntervalMs;
}

/** 仅由本机服务在构造时提供。HTTP 请求不能指定配置读取函数或观察器。 */
export type AnswerOptions = {
  showProviderErrors?: boolean;
  resolveModelConfig?: typeof readModelConfig;
  onLookup?: (answerId: string, lookup: ModelLookup) => void;
  onUsage?: (answerId: string, usage: ModelUsage) => void;
  onOutputBoundary?: (answerId: string, boundary: ModelOutputBoundary) => void;
  onGenerationEnd?: (answerId: string) => void;
  onModelError?: (answerId: string, kind: ModelError['kind']) => void;
};

export async function runAnswer(
  request: ModelRequest,
  channel: ReturnType<typeof openSse>,
  timeoutMs: number | undefined = request.mode === 'mock' ? mockTimeoutMs : undefined,
  options: AnswerOptions = {},
) {
  const { answerId } = request;
  const envelope = { schemaVersion: 1, answerId } as const;
  const { protocol } = request;
  const previewsMarkdown = protocol !== 'legacy';
  let coordinator: RepairCoordinator | undefined;
  const stop = new AbortController();
  const signal = AbortSignal.any([channel.signal, stop.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let compileTimer: ReturnType<typeof setTimeout> | undefined;
  let backgroundFailure: { error: unknown } | undefined;
  let previewOpen = previewsMarkdown;
  let markdownCursor: Parameters<RepairCoordinator['session']['markdownDelta']>[0];
  let latest: ProgramSnapshot | undefined;
  let publishedVersion = 0;
  let usage: AnswerUsage | undefined;
  let providerMessage: string | undefined;
  const terminalEnvelope = () => {
    const repairWaitMs = coordinator?.timing.waitMs;
    return { ...envelope, ...(usage && { usage }), ...(repairWaitMs !== undefined && { repairWaitMs }) };
  };

  function recordUsage(report: ModelUsage) {
    usage = { inputTokens: report.input_tokens, outputTokens: report.output_tokens };
    options.onUsage?.(answerId, report);
  }

  async function sendDiagnostic(diagnostic: CompileDiagnostic, recoverable: boolean) {
    const { stage, line, column } = diagnostic;
    await channel.send({
      ...envelope, type: 'diagnostic', stage, line, message: safeDiagnosticMessage(diagnostic),
      ...(column === undefined ? {} : { column }), ...(recoverable ? { recoverable } : {}),
    });
  }

  async function rejectOutput(diagnostic: CompileDiagnostic) {
    await sendDiagnostic(diagnostic, false);
    return new OutputError(diagnostic.stage === 'protocol' ? '模型输出不符合所选协议。' : '模型输出未通过编译。');
  }

  async function publish(result: CompileResult, repairCandidate = false) {
    for (const diagnostic of result.diagnostics ?? []) {
      await sendDiagnostic(diagnostic, true);
    }
    if (result.diagnostic) throw await rejectOutput(result.diagnostic);
    if (result.snapshot) {
      // 试编译使用独立的编译器，外部版本只由已发布的序列决定。
      const program = { ...result.snapshot, version: publishedVersion + 1 };
      if (request.mode === 'live' && result.repairs?.length) {
        await channel.send({ ...envelope, type: 'repair.records', version: program.version, repairs: result.repairs });
      }
      await channel.send({ ...envelope, type: 'program.snapshot', program });
      publishedVersion = program.version;
      // 修复复核需要编译器关联到原快照的计划。
      latest = result.snapshot;
      if (!repairCandidate) markdownCursor = undefined;
    }
  }

  function clearCompileTimer() {
    clearTimeout(compileTimer);
    compileTimer = undefined;
  }

  try {
    await channel.send({ ...envelope, type: 'answer.start' });
    const resolveModelConfig = options.resolveModelConfig ?? readModelConfig;
    const settings = request.mode === 'live' ? await resolveModelConfig(request.model) : undefined;
    const deadline = settings?.enabled ? settings.timeoutMs ?? timeoutMs : timeoutMs;
    // 同一问题的所有查阅、正文及修复共享显式时限，留空时仅响应取消和断开。
    if (deadline !== undefined) timer = setTimeout(() => stop.abort(), deadline);
    const work = new RepairCoordinator(request, settings, signal, m => channel.send(m), publish);
    coordinator = work;
    let source = '';
    const bytes = new Utf8ByteCounter();
    let lastCompile = -Infinity;

    async function compilePrefix() {
      clearCompileTimer();
      lastCompile = performance.now();
      await work.compile(source);
      if (!previewOpen || signal.aborted) return;
      const next = work.session.markdownDelta(markdownCursor);
      if (!next || (next.offset === 0 && !next.delta.trim())) return;
      const { block, offset, delta } = next;
      await channel.send({ ...envelope, type: 'markdown.delta', offset, delta });
      markdownCursor = { block, length: offset + delta.length };
    }

    function scheduleCompile(elapsed: number) {
      if (compileTimer !== undefined) return;
      const scheduled = setTimeout(() => {
        void work.enqueue(async () => {
          if (compileTimer === scheduled) await compilePrefix();
        }).catch(error => {
          if (signal.aborted || !previewOpen) return;
          backgroundFailure = { error };
          stop.abort(error);
        });
      }, Math.max(0, compileIntervalMs - elapsed));
      compileTimer = scheduled;
    }

    // 查阅信号、回执和正文复用同一条发送队列。查询内容不增加源码偏移，也不占用修复额度。
    function publishLookupStart() {
      return work.enqueue(() => channel.send({ ...envelope, type: 'model.lookup.start' }));
    }

    async function publishLookup(lookup: ModelLookup) {
      await work.enqueue(async () => {
        const { components, elapsedMs, usage: receipt } = lookup;
        const report: ModelLookup = { components: [...components], elapsedMs,
          ...(receipt && { usage: { inputTokens: receipt.inputTokens, outputTokens: receipt.outputTokens } }) };
        await channel.send({ ...envelope, type: 'model.lookup', ...report });
        options.onLookup?.(answerId, report);
      });
    }

    const { onOutputBoundary } = options;
    const stream = streamModel(request, signal, settings, {
      onProviderError: options.showProviderErrors && settings?.enabled ? (raw, status) => {
        providerMessage = providerDetail(raw, status, settings.apiKey, request.question, settings.baseURL);
      } : undefined,
      onUsage: request.mode === 'live' ? recordUsage : undefined,
      onBoundary: onOutputBoundary && (boundary => onOutputBoundary(answerId, boundary)),
      onLookup: request.mode === 'live' ? publishLookup : undefined,
      onLookupStart: request.mode === 'live' ? publishLookupStart : undefined,
    });
    for await (const delta of stream) {
      await work.enqueue(async () => {
        source += delta;
        if ((request.mode === 'live' || previewsMarkdown) && delta && bytes.append(delta) <= maxModelSourceBytes) {
          if (request.mode === 'live') {
            await channel.send({ ...envelope, type: 'model.delta', delta });
            signal.throwIfAborted();
          }
          const boundary = protocol === 'json' && delta.includes('}');
          const elapsed = performance.now() - lastCompile;
          if (!boundary && !shouldCompile(delta, source.length - work.session.length, elapsed)) {
            // 显式协议的安全正文在上游暂停时也要有界刷新。
            if (previewsMarkdown) scheduleCompile(elapsed);
            return;
          }
        }
        await compilePrefix();
      });
    }
    work.timing.endMain(performance.now());
    if (request.mode === 'live') options.onGenerationEnd?.(answerId);
    previewOpen = false;
    clearCompileTimer();
    signal.throwIfAborted();
    if (!source.trim()) throw new OutputError('模型未返回可显示的内容。');
    await work.enqueue(() => work.compile(source, true));
    await work.drain();
    const hadRecoverableError = work.session.incomplete;
    signal.throwIfAborted();
    const root = latest && inspectPlan(latest).root;
    if (!root?.children?.length ||
        root.children.every(node => node.type === 'Markdown' && !node.props.content.trim()) ||
        (hadRecoverableError && !isRenderable(root))) {
      throw new OutputError('模型未返回可显示的内容。');
    }
    const baseline = work.session.terminalBaseline(publishedVersion);
    if (baseline) {
      await channel.send({ ...envelope, type: 'repair.baseline', ...baseline });
      signal.throwIfAborted();
    }
    await channel.send(hadRecoverableError
      ? { ...terminalEnvelope(), type: 'answer.error', message: '部分组件无法显示。', partial: true }
      : { ...terminalEnvelope(), type: 'answer.complete' });
  } catch (error) {
    previewOpen = false;
    clearCompileTimer();
    const receipt = await coordinator?.close();
    if (!channel.signal.aborted) {
      if (receipt) await channel.send(receipt);
      let failure = backgroundFailure ? backgroundFailure.error : error;
      if (failure instanceof ModelError && failure.kind === 'sourceLimit' && !stop.signal.aborted) {
        // 未确认阶段的文本尚无公开原文坐标。与编译入口共用输入诊断和终态。
        failure = await rejectOutput({ stage: 'input', line: 1, message: failure.message });
      }
      const message = stop.signal.aborted && !backgroundFailure ? '模型请求超时。'
        : failure instanceof ModelError || failure instanceof OutputError ? failure.message : '模型生成失败。';
      if (request.mode === 'live' && failure instanceof ModelError) options.onModelError?.(answerId, failure.kind);
      await channel.send({ ...terminalEnvelope(), type: 'answer.error', message,
        ...(providerMessage && failure instanceof ModelError && !signal.aborted && { providerMessage }) });
    }
  } finally {
    clearTimeout(timer);
    stop.abort();
    channel.end();
  }
}
