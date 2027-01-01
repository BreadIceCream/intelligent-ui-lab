import { ComponentLookups, isReasoningEffort, maxModelSourceBytes, Utf8ByteCounter, type ModelLookup, type ModelProtocol, type ModelRequest } from '@iui/protocol';
import OpenAI from 'openai';
import { readModelConfig, type ModelConfig } from './config';
import { buildGenerationInstructions, generationFormat, lookupContent, parseLookup } from './discovery';
import { renderToolName, requestFormat } from './formats';
import { LookupToolStream } from './lookup-stream';
import { createMockFetch } from './mock';
import { createProviderClient } from './openai-client';
import { isToolIdentity, ModelOutputError, ModelOutputItems, type IndexedOutput, type ModelOutputBoundary } from './output-items';
import { buildInstructions } from './prompt';
import { isReasoningParameter } from './reasoning';

const mockApiKey = 'iui-offline-placeholder';
const mockModel = 'iui-offline';
const messages = {
  disabled: '请在设置中配置 API 密钥并选择有效模型。',
  configuration: '真实模型配置不完整。',
  invalidLimit: 'OPENAI_MAX_OUTPUT_TOKENS 请填写正整数或留空。',
  invalidTimeout: 'OPENAI_TIMEOUT_MS 请填写 1 到 2147483647 的整数或留空。',
  refusal: '模型拒绝回答。',
  failed: '模型生成失败。',
  incomplete: '模型未完成回答。',
  interrupted: '模型流意外断开。',
  upstream: '模型请求失败。',
  protocol: '模型输出与所选协议不符。',
  sourceLimit: '原文超过 64 KiB 的 UTF-8 大小上限。',
  rejectedFormat: '模型服务拒绝了所选输出协议。请改选服务支持的协议后重新提交。',
  rejectedLookup: '上游拒绝了组件查阅工具或工具组合。请检查模型是否支持函数调用和所选协议。',
  invalidEffort: '推理强度无效。请选择低、中、高、超高或最高。',
  rejectedEffort: '上游拒绝了所选推理强度。请选择其他档位。',
  cancelled: '模型请求已取消。',
} as const;

export class ModelError extends Error {
  override readonly name = 'ModelError';

  constructor(readonly kind: keyof typeof messages, message: string = messages[kind]) { super(message); }
}

export type ModelUsage = Pick<OpenAI.Responses.ResponseUsage, 'input_tokens' | 'output_tokens'>;
export type { ModelOutputBoundary } from './output-items';

type ToolCall = OpenAI.Responses.ResponseCustomToolCall;
type ToolInputEvent = OpenAI.Responses.ResponseCustomToolCallInputDeltaEvent
  | OpenAI.Responses.ResponseCustomToolCallInputDoneEvent;

class RenderToolStream {
  private call?: { id: string; callId: string; outputIndex: number };
  private input = '';
  private readonly bytes = new Utf8ByteCounter();
  private inputDone = false;
  private outputDone = false;

  begin(item: ToolCall, outputIndex: number): void {
    if (this.call || item.name !== renderToolName || item.namespace != null
      || !isToolIdentity(item.id) || !isToolIdentity(item.call_id) || item.input !== '') {
      throw new ModelError('protocol');
    }
    this.call = { id: item.id, callId: item.call_id, outputIndex };
  }

  push(event: ToolInputEvent): string | undefined {
    const { item_id, output_index } = event;
    if (!this.call || this.inputDone || this.call.id !== item_id || this.call.outputIndex !== output_index) {
      throw new ModelError('protocol');
    }
    if (event.type === 'response.custom_tool_call_input.done') {
      if (!this.input || event.input !== this.input) throw new ModelError('protocol');
      this.inputDone = true;
      return;
    }
    if (typeof event.delta !== 'string') throw new ModelError('protocol');
    if (this.bytes.append(event.delta) > maxModelSourceBytes) throw new ModelError('sourceLimit');
    this.input += event.delta;
    return event.delta;
  }

  end(item: ToolCall, outputIndex: number): void {
    if (!this.inputDone || this.outputDone || outputIndex !== this.call?.outputIndex || !this.matches(item)) {
      throw new ModelError('protocol');
    }
    this.outputDone = true;
  }

  complete(output: readonly IndexedOutput[]): void {
    const [entry] = output;
    if (!this.outputDone || output.length !== 1 || entry?.item.type !== 'custom_tool_call'
      || entry.index !== this.call?.outputIndex || !this.matches(entry.item)) {
      throw new ModelError('protocol');
    }
  }

  private matches(item: ToolCall): boolean {
    return item.name === renderToolName && item.namespace == null
      && item.id === this.call?.id && item.call_id === this.call?.callId && item.input === this.input;
  }
}

function readUsage(usage: OpenAI.Responses.Response['usage']): ModelUsage | undefined {
  if (!usage) return;
  const { input_tokens, output_tokens } = usage;
  if (Number.isSafeInteger(input_tokens) && input_tokens >= 0
    && Number.isSafeInteger(output_tokens) && output_tokens >= 0) {
    return { input_tokens, output_tokens };
  }
}

function rejectedFormat(param: unknown, code: unknown, protocol: ModelProtocol, allowLookup: boolean) {
  const parameter = typeof param === 'string' ? param.split(/[.\[]/u)[0] : undefined;
  if (parameter === 'tools' || parameter === 'tool_choice' || parameter === 'parallel_tool_calls') {
    // 启用查阅时，函数工具在第 0 项，C 的渲染工具在第 1 项。
    if (protocol === 'cfg' && (!allowLookup || typeof param === 'string' &&
        (/^tools(?:\[1\]|\.1)(?:[.\[]|$)/u.test(param) || /\.format(?:[.\[]|$)/u.test(param)))) return 'rejectedFormat';
    if (allowLookup) return 'rejectedLookup';
  }
  if (protocol === 'json' && (parameter === 'text' || parameter === 'response_format' || code === 'invalid_json_schema')) {
    return 'rejectedFormat';
  }
}

type RejectionContext = { protocol: ModelProtocol; allowLookup: boolean; hasEffort: boolean };

const remoteMessages = {
  authentication: '模型服务未接受 API 密钥。请检查密钥是否有效，且与当前 API 根地址匹配。',
  permission: '模型服务拒绝生成请求。请检查当前密钥是否有调用该模型的权限。',
  notFound: '模型服务未找到生成接口或模型。请检查 API 根地址和模型 ID，并确认服务支持 Responses API。',
  quota: '模型服务拒绝了计费请求。请检查账户余额或可用额度。',
  rateLimit: '模型服务限制了生成频率。请稍等后再提交。',
  requestSize: '模型服务拒绝了过长的生成请求。请缩短问题或选用支持更长上下文的模型。',
  rejected: '模型服务拒绝了生成参数。请确认模型支持 Responses API、流式输出和所选协议。',
  unsupported: '该地址不支持生成请求。请确认 API 根地址对应支持 Responses API 的服务。',
  connection: '无法连接模型服务。请检查 API 根地址和网络连接。',
  timeout: '连接模型服务超时。请检查网络和请求超时设置后再提交。',
  upstreamTimeout: '模型服务返回请求超时。请稍后再提交，或缩短问题。',
  unavailable: '模型服务暂时无法处理生成请求。请检查服务状态或稍后再提交。',
} as const;

function codeMessage(code: unknown): string | undefined {
  switch (code) {
    case 'invalid_api_key': return remoteMessages.authentication;
    case 'model_not_found': return remoteMessages.notFound;
    case 'insufficient_quota': return remoteMessages.quota;
    case 'rate_limit_exceeded': return remoteMessages.rateLimit;
    case 'context_length_exceeded': return remoteMessages.requestSize;
    case 'invalid_prompt': return '模型服务拒绝了输入。请修改问题后再提交。';
    case 'server_error': return remoteMessages.unavailable;
  }
}

function statusMessage(status: number | undefined, code: unknown): string | undefined {
  switch (status) {
    case undefined: return codeMessage(code);
    case 400:
    case 422: return codeMessage(code) ?? remoteMessages.rejected;
    case 401: return remoteMessages.authentication;
    case 402: return remoteMessages.quota;
    case 403: return remoteMessages.permission;
    case 404: return remoteMessages.notFound;
    case 405:
    case 501: return remoteMessages.unsupported;
    case 408:
    case 504: return remoteMessages.upstreamTimeout;
    case 413: return remoteMessages.requestSize;
    case 429: return code === 'insufficient_quota' ? remoteMessages.quota : remoteMessages.rateLimit;
    default: return status >= 500 ? remoteMessages.unavailable : undefined;
  }
}

function upstreamFailure(kind: 'upstream' | 'failed', { status, param, code }: { status?: number; param?: unknown; code?: unknown },
  { protocol, allowLookup, hasEffort }: RejectionContext): ModelError {
  if (status === undefined || status === 400 || status === 422) {
    const refusal = hasEffort && isReasoningParameter(param)
      ? 'rejectedEffort' : rejectedFormat(param, code, protocol, allowLookup);
    if (refusal) return new ModelError(kind === 'failed' ? kind : refusal, messages[refusal]);
  }
  const message = statusMessage(status, code);
  if (status !== undefined && Number.isInteger(status) && status >= 400 && status <= 599) {
    return new ModelError(kind, `HTTP ${status} · ${message ?? '模型服务拒绝了请求。请检查接口设置和服务状态。'}`);
  }
  return new ModelError(kind, message);
}

type LookupRound = {
  components: ModelLookup['components'];
  continuation: OpenAI.Responses.ResponseInput;
  callId: string;
  ids: string[];
  usage?: ModelUsage;
};

type StreamModelOptions = {
  onProviderError?: (message: unknown, status?: number) => void;
  onUsage?: (usage: ModelUsage) => void;
  onBoundary?: (boundary: ModelOutputBoundary) => void;
  onLookup?: (lookup: ModelLookup) => Promise<void>;
  onLookupStart?: () => Promise<void>;
};

type RoundOptions = Pick<StreamModelOptions, 'onUsage' | 'onBoundary' | 'onLookupStart' | 'onProviderError'> & RejectionContext & { live: boolean };

async function* readRound(stream: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>, signal: AbortSignal,
  { live, protocol, allowLookup, hasEffort, onUsage, onBoundary, onLookupStart, onProviderError }: RoundOptions,
): AsyncGenerator<string, LookupRound | undefined> {
  const round: { action?: 'text' | 'render' | 'lookup' } = {};
  function claim(kind: NonNullable<typeof round.action>) {
    if (round.action !== undefined && round.action !== kind) throw new ModelError('protocol');
    round.action = kind;
  }

  const render = protocol === 'cfg' ? new RenderToolStream() : undefined;
  const lookup = live && allowLookup ? new LookupToolStream() : undefined;
  const items = new ModelOutputItems(live, !render, onBoundary, () => claim('text'), allowLookup);
  let responseId: string | undefined;
  function verifyResponse(id: unknown) {
    if (id !== undefined && !isToolIdentity(id)) throw new ModelError('protocol');
    if (responseId !== undefined && id !== responseId) throw new ModelError('protocol');
    if (typeof id === 'string') responseId = id;
  }

  function report(usage: ModelUsage | undefined) {
    if (live && usage) onUsage?.(usage);
  }

  for await (const event of stream) {
    signal.throwIfAborted();
    switch (event.type) {
      case 'response.created':
      case 'response.in_progress':
        verifyResponse(event.response.id);
        break;
      case 'response.output_item.added':
      case 'response.output_item.done': {
        const { item, output_index: index } = event;
        const { phase, pending, text } = items.boundary(event);
        if (phase === 'commentary' || item.type === 'reasoning') break;
        const added = event.type === 'response.output_item.added';
        if (item.type === 'message') {
          // 拒答可能先开启一条尚无正文的消息，等内容明确后再检查其协议。
          if (render && !pending && (!added || item.content.length > 0)) throw new ModelError('protocol');
          if (text) yield text;
        } else if (item.type === 'function_call' && lookup) {
          claim('lookup');
          if (added) {
            lookup.begin(item, index);
            signal.throwIfAborted();
            await onLookupStart?.();
            signal.throwIfAborted();
          } else lookup.end(item, index);
        } else if (item.type === 'custom_tool_call' && render) {
          claim('render');
          if (added) render.begin(item, index);
          else render.end(item, index);
        } else if (live || protocol !== 'legacy') {
          throw new ModelError('protocol');
        }
        break;
      }
      case 'response.custom_tool_call_input.delta':
      case 'response.custom_tool_call_input.done': {
        if (!live && protocol === 'legacy') break;
        if (!render) throw new ModelError('protocol');
        const delta = render.push(event);
        if (delta) yield delta;
        break;
      }
      case 'response.function_call_arguments.delta':
      case 'response.function_call_arguments.done':
        if (!live && protocol === 'legacy') break;
        if (!lookup) throw new ModelError('protocol');
        lookup.push(event);
        break;
      case 'response.output_text.delta': {
        if (typeof event.delta !== 'string') throw new ModelError('upstream');
        const delta = items.delta(event);
        if (delta) yield delta;
        break;
      }
      case 'response.output_text.done':
        items.textDone(event);
        break;
      case 'response.refusal.delta':
      case 'response.refusal.done':
        throw new ModelError('refusal');
      case 'response.content_part.added':
      case 'response.content_part.done':
        items.part(event);
        break;
      case 'response.failed': {
        verifyResponse(event.response.id);
        report(readUsage(event.response.usage));
        const { param, code, message } = event.response.error ?? {};
        onProviderError?.(message);
        throw upstreamFailure('failed', { param, code }, { protocol, allowLookup, hasEffort });
      }
      case 'response.incomplete': {
        verifyResponse(event.response.id);
        report(readUsage(event.response.usage));
        const reason = event.response.incomplete_details?.reason;
        if (reason === 'max_output_tokens') throw new ModelError('incomplete', '生成达到了输出 Token 上限。请缩短问题或调整最大输出 Token。');
        if (reason === 'content_filter') throw new ModelError('incomplete', '模型服务的内容过滤中止了生成。请修改问题后再提交。');
        throw new ModelError('incomplete');
      }
      case 'error':
        onProviderError?.(event.message);
        throw upstreamFailure('upstream', { param: event.param, code: event.code }, { protocol, allowLookup, hasEffort });
      case 'response.completed': {
        const { id, status, output, output_text: outputText } = event.response;
        verifyResponse(id);
        const usage = readUsage(event.response.usage);
        let next: LookupRound | undefined;
        try {
          if (status !== 'completed') throw new ModelError('upstream');
          const answer = items.complete(output, outputText);
          if (lookup && round.action === 'lookup') {
            const { call, index } = lookup.complete(answer);
            const components = parseLookup(call.arguments);
            if (!components?.length) throw new ModelError('protocol');
            const reasoning = items.continuation(output, outputText);
            const continuation = [...reasoning, { index, item: call }].sort((a, b) => a.index - b.index).map(({ item }) => item);
            next = { components, continuation, callId: call.call_id, ids: [...reasoning.map(({ item }) => item.id), call.id], usage };
          } else if (render) {
            render.complete(answer);
          } else if (protocol === 'json') {
            const message = answer[0]?.item;
            if (answer.length !== 1 || message?.type !== 'message' || message.content.length !== 1 ||
                message.content[0]?.type !== 'output_text') throw new ModelError('protocol');
          } else if (live && answer.some(({ item }) => item.type !== 'message')) {
            throw new ModelError('protocol');
          }
        } finally {
          if (!next) report(usage);
        }
        return next;
      }
    }
  }
  throw new ModelError('interrupted');
}

export async function* streamModel(
  request: ModelRequest, signal: AbortSignal, settings?: ModelConfig,
  { onUsage, onBoundary, onLookup, onLookupStart, onProviderError }: StreamModelOptions = {},
): AsyncGenerator<string> {
  const { protocol } = request;
  const live = request.mode === 'live';
  const effort = live ? request.reasoningEffort : undefined;
  let allowLookup = false;
  try {
    signal.throwIfAborted();
    if (request.mode === 'live' && effort !== undefined &&
        (!request.model || !isReasoningEffort(effort))) throw new ModelError('invalidEffort');
    const config = request.mode === 'live' ? settings ?? await readModelConfig(request.model) : undefined;
    if (config && !config.enabled) throw new ModelError(config.reason ?? 'disabled');
    const apiKey = config ? config.apiKey : mockApiKey;
    const model = config ? config.model : mockModel;
    if (!apiKey || !model || request.mode === 'live' && request.model !== undefined && request.model !== model) {
      throw new ModelError('configuration');
    }
    const client = createProviderClient(apiKey, {
      baseURL: config?.baseURL,
      timeoutMs: config?.timeoutMs,
      fetch: request.mode === 'mock' ? createMockFetch(request.scenario, protocol) : undefined,
    });
    const lookups = new ComponentLookups();
    const itemIds = new Set<string>();
    const callIds = new Set<string>();
    let transcript: OpenAI.Responses.ResponseInput | undefined;

    for (;;) {
      signal.throwIfAborted();
      allowLookup = live && lookups.available;
      const started = performance.now();
      const stream = await client.responses.create({
        model,
        instructions: live ? buildGenerationInstructions(protocol, allowLookup) : buildInstructions(protocol),
        input: transcript ?? request.question,
        store: false,
        stream: true,
        ...(live ? generationFormat(protocol, allowLookup) : requestFormat(protocol)),
        ...(effort !== undefined ? { reasoning: { effort } } : {}),
        ...(config?.maxOutputTokens !== undefined ? { max_output_tokens: config.maxOutputTokens } : {}),
      }, { signal });
      let publishDelay = 0;
      const next = yield* readRound(stream, signal, {
        live, protocol, allowLookup, hasEffort: effort !== undefined, onUsage, onBoundary, onProviderError,
        onLookupStart: onLookupStart && (async () => {
          const publishing = performance.now();
          await onLookupStart();
          publishDelay = performance.now() - publishing;
        }),
      });
      if (!next) return;
      // 临时信号的发送等待不计入本轮模型耗时。
      const elapsedMs = Math.max(0, Math.round(performance.now() - started - publishDelay));
      signal.throwIfAborted();

      let result: string;
      try {
        if (callIds.has(next.callId) || next.ids.some(id => itemIds.has(id))) throw new ModelError('protocol');
        result = lookupContent(next.components, protocol, lookups.known);
        if (!lookups.add(next.components)) throw new ModelError('protocol');
      } catch (error) {
        if (next.usage) onUsage?.(next.usage);
        throw error;
      }
      const { usage } = next;
      await onLookup?.({
        components: next.components, elapsedMs,
        ...(usage && { usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } }),
      });
      signal.throwIfAborted();
      callIds.add(next.callId);
      for (const id of next.ids) itemIds.add(id);
      transcript ??= [{ role: 'user', content: request.question }];
      transcript.push(...next.continuation, { type: 'function_call_output', call_id: next.callId, output: result });
    }
  } catch (error) {
    if (signal.aborted) throw new ModelError('cancelled');
    if (error instanceof ModelError) throw error;
    if (error instanceof ModelOutputError) throw new ModelError(error.kind);
    if (error instanceof OpenAI.APIConnectionTimeoutError) throw new ModelError('upstream', remoteMessages.timeout);
    if (error instanceof OpenAI.APIConnectionError) throw new ModelError('upstream', remoteMessages.connection);
    if (error instanceof OpenAI.APIError) {
      // SDK 的 Error.message 可能包含整个响应体，只读取服务提供的结构化消息。
      const body = error.error;
      if (body && typeof body === 'object' && 'message' in body) onProviderError?.(body.message, error.status);
      throw upstreamFailure('upstream', error, { protocol, allowLookup, hasEffort: effort !== undefined });
    }
    throw new ModelError('upstream');
  }
}
