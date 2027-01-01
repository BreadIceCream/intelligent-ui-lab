import { inspectPlan, type CompileDiagnostic, type CompileResult } from '@iui/compiler';
import { RepairCoordinator } from './repair/coordinator';
import { componentMetadata, includesApiKey, maxModelSourceBytes, Utf8ByteCounter, type AnswerUsage, type ModelLookup, type ModelRequest, type ProgramSnapshot, type UINode } from '@iui/protocol';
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

const componentFields = Object.values(componentMetadata).flatMap(component => Object.entries(component.fields));
const propertyNames = new Set(componentFields.map(([name]) => name));
const safeExpressionErrors = new Set([
  '禁止使用 Math.random', '不能改写外部或只读绑定', '不能访问保留的内部变量',
  '不允许模块、宿主或动态界面语法', '只允许同步计算', '禁止声明访问器',
  '计算引用了未声明的值，已隔离', '局部脚本错误超过恢复上限',
  '计算引用了未声明的值，已暂停发布相关内容', '无法安全隔离可能改写其他计算的代码',
  '普通代码围栏内的 js live 不会执行，请检查围栏配对',
  '禁止读取或声明保留字段', '同一作用域不能重复声明变量', '数组不能含空项',
]);
const enumErrors = componentFields.flatMap(([, field]) => field.values
  ? [`必须是 ${field.values.join(' 或 ')} 中的一项`] : []);
const safeValidationErrors = new Set([
  ...enumErrors,
  '必须是字符串', '必须是非空字符串', '必须是布尔值', '必须是有限数值', '必须是安全整数', '必须是普通数组',
  '必须是非负数值', '数组至少要有一项', '数值的数量必须与数据标签一致', '每行的单元格数量必须与列标题数量一致',
  '面板数必须与选项数一致', '最小值必须小于最大值', '当前值必须在 0 到 100 之间', '当前值必须与一个选项匹配', '步长必须大于 0',
  '必须是 0001–9999 年内格式为 YYYY-MM-DD 的有效公历日期',
]);

function isRenderable(node: UINode): boolean {
  if (node.type === 'Card' && node.props.title?.trim()) return true;
  if (node.children) return node.type === 'Disclosure' || node.children.some(isRenderable);
  return !('content' in node.props) || node.props.content.trim() !== '';
}

// Keep the diagnostic's cause and location without relaying source fragments or Babel errors.
function safeDiagnosticMessage({ stage, message }: CompileDiagnostic): string {
  switch (stage) {
    case 'protocol':
      // 外层解码器只提供固定提示，不含原文或上游错误。
      return `${message}。`;
    case 'input':
      return '原文超过 64 KiB 的 UTF-8 大小上限。';
    case 'parse':
      if (message === '完整代码块语法无效，已隔离') return '完整代码块语法无效，已隔离。';
      if (message === 'js live 围栏缺少结束行') return '执行块缺少结束围栏。';
      if (message === 'JSX 组件结束后请另起一行') return 'JSX 组件结束后需要换行。';
      if (message === 'JSX 组件未闭合' || message.startsWith('Expected corresponding JSX closing tag')) {
        return 'JSX 标签未正确闭合。';
      }
      if (/嵌套过深|层嵌套|扫描超过预算/u.test(message)) return '语法超出嵌套或扫描上限。';
      return 'JavaScript 或 JSX 语法无效。';
    case 'compile':
      if (safeExpressionErrors.has(message)) return `${message}。`;
      if (message === '局部组件错误超过恢复上限') return '局部组件错误超过恢复上限。';
      if (message.startsWith('未知组件 ') || message === '只能使用注册的组件名') return '组件名称未注册。';
      if (message.startsWith('重复属性 ')) return '同一组件的属性不能重复。';
      if (message.startsWith('不支持的属性 ')) {
        const name = message.slice('不支持的属性 '.length);
        return propertyNames.has(name) ? `当前组件不支持 ${name} 属性。` : '组件使用了不受支持的属性。';
      }
      if (message === '不支持展开或命名空间属性') return '组件使用了不受支持的属性。';
      if (message.endsWith(' 不允许动态绑定')) {
        const property = message.split(' ', 1)[0];
        return propertyNames.has(property) ? `${property} 属性不支持动态绑定。` : '此属性不支持动态绑定。';
      }
      if (message === '属性表达式不能为空') return '属性表达式不能为空。';
      if (message === '该属性需要显式赋值') return '该属性需要显式赋值。';
      if (/^缺少 on(?:Change|Click)$|setter|事件回调/u.test(message)) return '控件的事件绑定不符合要求。';
      if (message.endsWith('必须绑定已声明状态')) return '控件属性必须绑定已声明的状态。';
      if (message.startsWith('该引用必须是已声明的值')) return '表达式引用了未声明的值。';
      if (/^(?:模板|计算语法)最多/u.test(message)) return '模板或计算超出编译上限。';
      return '组件内容或计算表达式不符合编译规则。';
    case 'validate':
      if (safeValidationErrors.has(message)) return `${message}。`;
      if (message.startsWith('当前值必须在 ')) return '当前值超出属性声明的范围。';
      if (message.startsWith('当前日期不能')) return '当前日期超出属性声明的范围。';
      return '组件属性值或程序绑定不符合约束。';
  }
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
