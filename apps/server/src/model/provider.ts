import { ComponentLookups, isReasoningEffort, maxModelSourceBytes, Utf8ByteCounter, type ModelLookup, type ModelProtocol, type ModelRequest } from '@iui/protocol';
import OpenAI from 'openai';
import { readModelConfig, type ModelConfig } from './config';
import { buildGenerationInstructions, generationFormat, lookupContent, parseLookup } from './discovery';
import { renderToolName, requestFormat } from './formats';
import { LookupToolStream } from './lookup-stream';
import { createMockFetch } from './mock';
import { isToolIdentity, ModelOutputError, ModelOutputItems, type IndexedOutput, type ModelOutputBoundary } from './output-items';
import { buildInstructions } from './prompt';
import { rejectedReasoningEffort } from './reasoning';

const baseURL = 'https://api.openai.com/v1';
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
  rejectedFormat: '上游拒绝了所选输出协议。',
  rejectedLookup: '上游拒绝了组件查阅工具或工具组合。请检查模型是否支持函数调用和所选协议。',
  invalidEffort: '推理强度无效。请重新选择档位或恢复默认。',
  rejectedEffort: '上游拒绝了所选推理强度。请选择其他档位或使用默认强度。',
  cancelled: '模型请求已取消。',
} as const;

export class ModelError extends Error {
  override readonly name = 'ModelError';

  constructor(readonly kind: keyof typeof messages) { super(messages[kind]); }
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
    if (allowLookup && (protocol !== 'cfg' || typeof param === 'string' && !/\.format(?:[.\[]|$)/u.test(param))) return 'rejectedLookup';
    if (protocol === 'cfg') return 'rejectedFormat';
  }
  if (protocol === 'json' && (parameter === 'text' || parameter === 'response_format' || code === 'invalid_json_schema')) {
    return 'rejectedFormat';
  }
}

type LookupRound = {
  components: ModelLookup['components'];
  continuation: OpenAI.Responses.ResponseInput;
  callId: string;
  ids: string[];
  usage?: ModelUsage;
};

type StreamModelOptions = {
  onUsage?: (usage: ModelUsage) => void;
  onBoundary?: (boundary: ModelOutputBoundary) => void;
  onLookup?: (lookup: ModelLookup) => Promise<void>;
  onLookupStart?: () => Promise<void>;
};

type RoundOptions = Pick<StreamModelOptions, 'onUsage' | 'onBoundary' | 'onLookupStart'> & {
  live: boolean;
  protocol: ModelProtocol;
  allowLookup: boolean;
  hasEffort: boolean;
};

async function* readRound(stream: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>, signal: AbortSignal,
  { live, protocol, allowLookup, hasEffort, onUsage, onBoundary, onLookupStart }: RoundOptions,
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
      case 'response.failed':
      case 'response.incomplete':
        verifyResponse(event.response.id);
        report(readUsage(event.response.usage));
        throw new ModelError(event.type === 'response.failed' ? 'failed' : 'incomplete');
      case 'error': {
        if (hasEffort && (event.param === 'reasoning' || event.param === 'reasoning.effort' || event.param === 'reasoning[effort]')) {
          throw new ModelError('rejectedEffort');
        }
        throw new ModelError(rejectedFormat(event.param, event.code, protocol, allowLookup) ?? 'upstream');
      }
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
  { onUsage, onBoundary, onLookup, onLookupStart }: StreamModelOptions = {},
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
    const client = new OpenAI({
      apiKey,
      adminAPIKey: null,
      organization: null,
      project: null,
      webhookSecret: null,
      baseURL,
      defaultHeaders: { Authorization: `Bearer ${apiKey}` },
      maxRetries: 0,
      ...(config?.timeoutMs !== undefined ? { timeout: config.timeoutMs } : {}),
      logLevel: 'off',
      fetchOptions: { redirect: 'error' },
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
        live, protocol, allowLookup, hasEffort: effort !== undefined, onUsage, onBoundary,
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
    if (effort !== undefined && rejectedReasoningEffort(error)) throw new ModelError('rejectedEffort');
    if (error instanceof OpenAI.BadRequestError) {
      const kind = rejectedFormat(error.param, error.code, protocol, allowLookup);
      if (kind) throw new ModelError(kind);
    }
    throw new ModelError('upstream');
  }
}
