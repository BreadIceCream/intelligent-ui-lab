import { isReasoningEffort, type ModelProtocol, type ModelRequest } from '@iui/protocol';
import OpenAI from 'openai';
import { readModelConfig, type ModelConfig } from './config';
import { renderToolName, requestFormat } from './formats';
import { createMockFetch } from './mock';
import { ModelOutputError, ModelOutputItems, type IndexedOutput, type ModelOutputBoundary } from './output-items';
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
  private inputDone = false;
  private outputDone = false;

  begin(item: ToolCall, outputIndex: number): void {
    if (this.call || item.name !== renderToolName || item.namespace != null
      || typeof item.id !== 'string' || !item.id || typeof item.call_id !== 'string'
      || !item.call_id || !Number.isSafeInteger(outputIndex) || outputIndex < 0 || item.input !== '') {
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

function reportUsage(usage: OpenAI.Responses.Response['usage'], onUsage?: (usage: ModelUsage) => void): void {
  if (!usage || !onUsage) return;
  const { input_tokens, output_tokens } = usage;
  if (Number.isSafeInteger(input_tokens) && input_tokens >= 0
    && Number.isSafeInteger(output_tokens) && output_tokens >= 0) {
    onUsage({ input_tokens, output_tokens });
  }
}

function rejectedFormat(error: unknown, protocol: ModelProtocol): boolean {
  if (!(error instanceof OpenAI.BadRequestError)) return false;
  const parameter = typeof error.param === 'string' ? error.param.split(/[.\[]/u)[0] : undefined;
  if (protocol === 'cfg') return parameter === 'tools' || parameter === 'tool_choice' || parameter === 'parallel_tool_calls';
  return protocol === 'json' && (parameter === 'text' || parameter === 'response_format' || error.code === 'invalid_json_schema');
}

export async function* streamModel(
  request: ModelRequest, signal: AbortSignal, settings?: ModelConfig, onUsage?: (usage: ModelUsage) => void,
  onBoundary?: (boundary: ModelOutputBoundary) => void,
): AsyncGenerator<string> {
  const { protocol } = request;
  const effort = request.mode === 'live' ? request.reasoningEffort : undefined;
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
    const toolStream = protocol === 'cfg' ? new RenderToolStream() : undefined;
    const items = new ModelOutputItems(request.mode === 'live', !toolStream, onBoundary);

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
    const stream = await client.responses.create({
      model,
      instructions: buildInstructions(protocol),
      input: request.question,
      store: false,
      stream: true,
      ...requestFormat(protocol),
      ...(effort !== undefined ? { reasoning: { effort } } : {}),
      ...(config?.maxOutputTokens !== undefined ? { max_output_tokens: config.maxOutputTokens } : {}),
    }, { signal });

    for await (const event of stream) {
      signal.throwIfAborted();
      switch (event.type) {
        case 'response.output_item.added':
        case 'response.output_item.done': {
          const { phase, pending, text } = items.boundary(event);
          if (text) yield text;
          if (protocol === 'legacy' || phase === 'commentary' || event.item.type === 'reasoning') break;
          if (event.item.type === 'message') {
            // A refusal message can open before its first content part arrives.
            if (toolStream && !pending && (event.type === 'response.output_item.done' || event.item.content.length > 0)) {
              throw new ModelError('protocol');
            }
            break;
          }
          if (!toolStream || event.item.type !== 'custom_tool_call') throw new ModelError('protocol');
          if (event.type === 'response.output_item.added') toolStream.begin(event.item, event.output_index);
          else toolStream.end(event.item, event.output_index);
          break;
        }
        case 'response.custom_tool_call_input.delta':
        case 'response.custom_tool_call_input.done': {
          if (protocol === 'legacy') break;
          if (!toolStream) throw new ModelError('protocol');
          const delta = toolStream.push(event);
          if (delta) yield delta;
          break;
        }
        case 'response.function_call_arguments.delta':
        case 'response.function_call_arguments.done':
          if (protocol !== 'legacy') throw new ModelError('protocol');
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
          if (request.mode === 'live') reportUsage(event.response.usage, onUsage);
          throw new ModelError('failed');
        case 'response.incomplete':
          if (request.mode === 'live') reportUsage(event.response.usage, onUsage);
          throw new ModelError('incomplete');
        case 'error':
          throw new ModelError('upstream');
        case 'response.completed': {
          if (request.mode === 'live') reportUsage(event.response.usage, onUsage);
          if (event.response.status !== 'completed') throw new ModelError('upstream');
          const output = items.complete(event.response.output, event.response.output_text);
          toolStream?.complete(output);
          if (protocol === 'json') {
            const message = output[0]?.item;
            if (output.length !== 1 || message?.type !== 'message' || message.content.length !== 1
              || message.content[0]?.type !== 'output_text') throw new ModelError('protocol');
          }
          return;
        }
      }
    }
    throw new ModelError('interrupted');
  } catch (error) {
    if (signal.aborted) throw new ModelError('cancelled');
    if (error instanceof ModelError) throw error;
    if (error instanceof ModelOutputError) throw new ModelError(error.kind);
    if (effort !== undefined && rejectedReasoningEffort(error)) throw new ModelError('rejectedEffort');
    if (rejectedFormat(error, protocol)) throw new ModelError('rejectedFormat');
    throw new ModelError('upstream');
  }
}
