import { defaultBaseURL } from '@iui/protocol';
import OpenAI, { type ClientOptions } from 'openai';

type ConnectionOptions = {
  baseURL?: string;
  timeoutMs?: number;
  fetch?: ClientOptions['fetch'];
};

export function createProviderClient(apiKey: string, {
  baseURL = defaultBaseURL, timeoutMs, fetch: send = globalThis.fetch,
}: ConnectionOptions = {}) {
  return new OpenAI({
    apiKey, baseURL, adminAPIKey: null, organization: null, project: null, webhookSecret: null,
    logLevel: 'off', maxRetries: 0,
    ...(timeoutMs !== undefined && { timeout: timeoutMs }),
    // SDK 环境变量可附加私有头部。只发出此连接自己的凭据和 JSON 头。
    fetch: (url, init) => send(url, {
      ...init, redirect: 'error', headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(init?.body != null && { 'Content-Type': 'application/json' }),
      },
    }),
  });
}
