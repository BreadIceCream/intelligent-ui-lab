import type { ModelRequest } from '@iui/protocol';
import OpenAI from 'openai';
import { readModelConfig, type ModelConfig } from './config';
import { createMockFetch } from './mock';
import { buildInstructions } from './prompt';

const baseURL = 'https://api.openai.com/v1';
const mockApiKey = 'iui-offline-placeholder';
const mockModel = 'iui-offline';
const messages = {
  disabled: '真实模型尚未启用。',
  configuration: '真实模型配置不完整。',
  invalidLimit: 'OPENAI_MAX_OUTPUT_TOKENS 请填写正整数或留空。',
  invalidTimeout: 'OPENAI_TIMEOUT_MS 请填写 1 到 2147483647 的整数或留空。',
  refusal: '模型拒绝回答。',
  failed: '模型生成失败。',
  incomplete: '模型未完成回答。',
  interrupted: '模型流意外断开。',
  upstream: '模型请求失败。',
  cancelled: '模型请求已取消。',
} as const;

export class ModelError extends Error {
  override readonly name = 'ModelError';

  constructor(readonly kind: keyof typeof messages) { super(messages[kind]); }
}

export async function* streamModel(
  request: ModelRequest, signal: AbortSignal, settings?: ModelConfig,
): AsyncGenerator<string> {
  try {
    signal.throwIfAborted();
    const config = request.mode === 'live' ? settings ?? await readModelConfig() : undefined;
    if (config && !config.enabled) throw new ModelError(config.reason ?? 'disabled');
    const apiKey = config?.apiKey ?? mockApiKey;
    const model = config?.model ?? mockModel;
    if (!apiKey || !model) throw new ModelError('configuration');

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
      fetch: request.mode === 'mock' ? createMockFetch(request.scenario) : undefined,
    });
    const stream = await client.responses.create({
      model,
      instructions: buildInstructions(),
      input: request.question,
      store: false,
      stream: true,
      ...(config?.maxOutputTokens !== undefined ? { max_output_tokens: config.maxOutputTokens } : {}),
    }, { signal });

    for await (const event of stream) {
      signal.throwIfAborted();
      switch (event.type) {
        case 'response.output_text.delta':
          if (typeof event.delta !== 'string') throw new ModelError('upstream');
          if (event.delta) yield event.delta;
          break;
        case 'response.refusal.delta':
        case 'response.refusal.done':
          throw new ModelError('refusal');
        case 'response.content_part.added':
        case 'response.content_part.done':
          if (event.part.type === 'refusal') throw new ModelError('refusal');
          break;
        case 'response.failed':
          throw new ModelError('failed');
        case 'response.incomplete':
          throw new ModelError('incomplete');
        case 'error':
          throw new ModelError('upstream');
        case 'response.completed':
          if (event.response.status !== 'completed') throw new ModelError('upstream');
          if (event.response.output.some(item => item.type === 'message' && item.content.some(part => part.type === 'refusal'))) {
            throw new ModelError('refusal');
          }
          return;
      }
    }
    throw new ModelError('interrupted');
  } catch (error) {
    if (signal.aborted) throw new ModelError('cancelled');
    if (error instanceof ModelError) throw error;
    throw new ModelError('upstream');
  }
}
