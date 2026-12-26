import type { ModelRequest } from '@iui/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proseSource, temperatureParts } from '../../../../fixtures/source';
import { createMockFetch } from './mock';
import { readModelConfig } from './config';
import { appendFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildInstructions } from './prompt';
import { ModelError, streamModel } from './provider';

vi.mock('./mock', async importOriginal => {
  const actual = await importOriginal<typeof import('./mock')>();
  return { createMockFetch: vi.fn(actual.createMockFetch) };
});

const actualMock = await vi.importActual<typeof import('./mock')>('./mock');
vi.mock('./config', () => ({ readModelConfig: vi.fn() }));
const actualConfig = await vi.importActual<typeof import('./config')>('./config');
const config = vi.mocked(readModelConfig);
let tempDir: string;
let localFile: URL;
const network = vi.fn<typeof fetch>();
const mockFetch = vi.mocked(createMockFetch);
const base = { answerId: 'offline-test', question: '   保留问题原文和字距？ 📖\n' };
const live = { ...base, mode: 'live' } as const;
const keyCanary = 'fake-api-key-test-canary';
const upstreamCanary = 'private upstream detail';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'iui-config-'));
  localFile = pathToFileURL(join(tempDir, '.env'));
  config.mockReset().mockImplementation(() => actualConfig.readModelConfig(localFile));
  vi.stubEnv('IUI_ENABLE_LIVE', '1');
  vi.stubEnv('OPENAI_API_KEY', 'unused-env-key');
  vi.stubEnv('OPENAI_MODEL', 'unused-env-model');
  vi.stubEnv('OPENAI_BASE_URL', 'https://unexpected.invalid/v1');
  vi.stubEnv('OPENAI_LOG', 'debug');
  network.mockReset().mockRejectedValue(new Error(upstreamCanary));
  vi.stubGlobal('fetch', network);
  mockFetch.mockReset().mockImplementation(scenario => actualMock.createMockFetch(scenario, 1));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function collect(request: ModelRequest, signal = new AbortController().signal) {
  const chunks: string[] = [];
  for await (const chunk of streamModel(request, signal)) chunks.push(chunk);
  return chunks;
}

function enableLive(model = 'offline-test-model', key = keyCanary) {
  writeFileSync(localFile, `IUI_ENABLE_LIVE=1\nOPENAI_MODEL="${model}"\nOPENAI_API_KEY="${key}"\n`);
}

function event(type: string, fields: Record<string, unknown> = {}) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
}

function sse(...frames: string[]) {
  return new Response(frames.join(''), { headers: { 'Content-Type': 'text/event-stream' } });
}

it('uses the official SDK once with independent input and instructions in offline mode', async () => {
  const requests: Request[] = [];
  mockFetch.mockImplementation(scenario => {
    const respond = actualMock.createMockFetch(scenario, 1);
    return (input, init) => {
      requests.push(new Request(input, init));
      return respond(input, init);
    };
  });
  expect(await collect({ ...base, mode: 'mock', scenario: 'temperature' })).toEqual(temperatureParts);
  expect(config).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.method).toBe('POST');
  expect(request.headers.get('Authorization')).toBe('Bearer iui-offline-placeholder');
  expect(await request.json()).toEqual({
    input: base.question, instructions: buildInstructions(), model: 'iui-offline',
    stream: true, store: false,
  });
  expect(network).not.toHaveBeenCalled();
});

it('does not use configured live credentials, even if mock was selected while live is enabled', async () => {
  enableLive();
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', `Authorization: Bearer ${keyCanary}`);
  const respond = actualMock.createMockFetch('prose', 1);
  const spy = vi.fn(respond);
  mockFetch.mockReturnValue(spy);
  expect((await collect({ ...base, mode: 'mock', scenario: 'prose' })).join('')).toBe(proseSource);
  expect(spy).toHaveBeenCalledTimes(1);
  const [input, init] = spy.mock.calls[0];
  expect(new Request(input, init).headers.get('Authorization')).toBe('Bearer iui-offline-placeholder');
  expect(network).not.toHaveBeenCalled();
});

it('splits a raw Responses SSE frame inside a multibyte UTF-8 character', async () => {
  const respond = actualMock.createMockFetch('prose', 1);
  const response = await respond('https://api.openai.com/v1/responses');
  const reader = response.body!.getReader();
  let previous = 0;
  let boundary = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (previous >= 0xc0 && (value[0] & 0xc0) === 0x80) boundary = true;
      previous = value[value.length - 1];
    }
  } finally {
    reader.releaseLock();
  }
  expect(boundary).toBe(true);
  expect(network).not.toHaveBeenCalled();
});

it('preserves the fixed valid prefix when the offline stream ends without a terminal event', async () => {
  const iterator = streamModel({ ...base, mode: 'mock', scenario: 'interrupt' }, new AbortController().signal);
  expect(await iterator.next()).toEqual({ value: temperatureParts[0], done: false });
  expect(await iterator.next()).toEqual({ value: temperatureParts[1], done: false });
  expect(await iterator.next()).toEqual({ value: expect.stringContaining('const fahrenheit'), done: false });
  await expect(iterator.next()).rejects.toMatchObject({ kind: 'interrupted' });
  expect(network).not.toHaveBeenCalled();
});

it('passes fixed invalid text to the compiler and rejects a simulated refusal', async () => {
  const input = { ...base, mode: 'mock' } as const;
  expect(await collect({ ...input, scenario: 'invalid' })).toEqual([
    ...temperatureParts.slice(0, 2), '<Unsupported />\n',
  ]);
  await expect(collect({ ...input, scenario: 'refusal' })).rejects.toMatchObject({ kind: 'refusal' });
  expect(network).not.toHaveBeenCalled();
});

it('cancels the simulated upstream during the gap before calculation', async () => {
  const abort = new AbortController();
  let upstreamSignal: AbortSignal | null | undefined;
  mockFetch.mockImplementation(scenario => {
    const respond = actualMock.createMockFetch(scenario, 20_000);
    return (input, init) => {
      upstreamSignal = init?.signal;
      return respond(input, init);
    };
  });
  const iterator = streamModel({ ...base, mode: 'mock', scenario: 'temperature' }, abort.signal);
  expect((await iterator.next()).value).toBe(temperatureParts[0]);
  expect((await iterator.next()).value).toBe(temperatureParts[1]);
  const next = iterator.next();
  abort.abort(new Error(upstreamCanary));
  await expect(next).rejects.toMatchObject({ kind: 'cancelled', message: '模型请求已取消。' });
  expect(upstreamSignal?.aborted).toBe(true);
  expect(network).not.toHaveBeenCalled();
});

it('blocks live mode by default and requires both configured values when enabled', async () => {
  await expect(collect(live)).rejects.toMatchObject({ kind: 'disabled' });
  writeFileSync(localFile, 'IUI_ENABLE_LIVE=0\nOPENAI_MODEL=mock\nOPENAI_API_KEY=mock');
  await expect(collect(live)).rejects.toMatchObject({ kind: 'disabled' });
  enableLive('  ');
  await expect(collect(live)).rejects.toMatchObject({ kind: 'configuration', message: '真实模型配置不完整。' });
  enableLive('offline-test-model', '');
  await expect(collect(live)).rejects.toMatchObject({ kind: 'configuration' });
  expect(network).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
});

it('reads updated .env settings on each live request without modifying the shell', async () => {
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  for (const model of ['first', 'second']) {
    enableLive(model);
    await collect(live);
    const request = new Request(...network.mock.calls.at(-1)!);
    expect(await request.json()).toMatchObject({ model });
  }
  expect(process.env.OPENAI_MODEL).toBe('unused-env-model');
});

it('omits a blank output limit and serializes only the current numeric override', async () => {
  vi.stubEnv('OPENAI_MAX_OUTPUT_TOKENS', '777');
  network.mockImplementation(async () => sse(event('response.completed', { response: { status: 'completed', output: [] } })));
  for (const value of [undefined, '', '"  "', '8192', '1024', '']) {
    enableLive();
    if (value !== undefined) appendFileSync(localFile, `OPENAI_MAX_OUTPUT_TOKENS=${value}\nOPENAI_TIMEOUT_MS=60000\n`);
    await collect(live);
    const body = await new Request(...network.mock.calls.at(-1)!).json();
    expect(body).toEqual({
      model: 'offline-test-model', input: base.question, instructions: buildInstructions(),
      stream: true, store: false,
      ...(value === '8192' || value === '1024' ? { max_output_tokens: Number(value) } : {}),
    });
  }
  expect(network).toHaveBeenCalledTimes(6);
});

it.each([
  ['OPENAI_MAX_OUTPUT_TOKENS', '0'], ['OPENAI_MAX_OUTPUT_TOKENS', '-5'],
  ['OPENAI_MAX_OUTPUT_TOKENS', '12.5'], ['OPENAI_MAX_OUTPUT_TOKENS', '1000ms'],
  ['OPENAI_MAX_OUTPUT_TOKENS', '9007199254740992'], ['OPENAI_TIMEOUT_MS', '2147483648'],
  ['OPENAI_TIMEOUT_MS', '0'], ['OPENAI_TIMEOUT_MS', 'private-invalid-value'],
])('rejects invalid %s before sending the request (%#)', async (key, value) => {
  enableLive();
  appendFileSync(localFile, `${key}=${value}\n`);
  const error = await collect(live).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ModelError);
  expect(String(error)).toContain(key);
  expect(String(error)).not.toContain('private-invalid-value');
  expect(network).not.toHaveBeenCalled();
});

it('uses the fixed live endpoint with redirects disabled and ignores repeated full text', async () => {
  enableLive();
  network.mockResolvedValue(sse(
    event('response.output_text.delta', { delta: '离' }),
    event('response.output_text.delta', { delta: '线' }),
    event('response.output_text.done', { text: '离线' }),
    event('response.completed', { response: { status: 'completed', output: [], output_text: '离线' } }),
  ));
  expect(await collect(live)).toEqual(['离', '线']);
  expect(network).toHaveBeenCalledTimes(1);
  const request = new Request(...network.mock.calls[0]);
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.redirect).toBe('error');
  expect(request.headers.get('Authorization')).toBe(`Bearer ${keyCanary}`);
  expect(await request.json()).toMatchObject({ model: 'offline-test-model', input: base.question });
  expect(mockFetch).not.toHaveBeenCalled();
});

it.each([
  [event('response.failed', { response: { error: { message: upstreamCanary } } }), 'failed'],
  [event('response.incomplete', { response: { incomplete_details: { reason: upstreamCanary } } }), 'incomplete'],
  [event('error', { code: 'server_error', message: upstreamCanary }), 'upstream'],
  [event('response.completed', { response: { status: 'completed', output: [{ type: 'message', content: [
    { type: 'refusal', refusal: upstreamCanary },
  ] }] } }), 'refusal'],
  [event('response.completed', { response: { status: 'failed', output: [] } }), 'upstream'],
  [`data: invalid ${upstreamCanary}\n\n`, 'upstream'],
  ['data: [DONE]\n\n', 'interrupted'],
])('classifies invalid or unsuccessful SDK termination %# without exposing upstream data', async (frame, kind) => {
  enableLive();
  network.mockResolvedValue(sse(frame));
  const error = await collect(live).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ModelError);
  expect(error).toMatchObject({ kind });
  expect(String(error)).not.toContain(upstreamCanary);
  expect(error).not.toHaveProperty('cause');
  expect(network).toHaveBeenCalledTimes(1);
});

it('does not retry HTTP errors and suppresses their body', async () => {
  enableLive();
  network.mockResolvedValue(new Response(JSON.stringify({ error: { message: `${upstreamCanary} ${keyCanary} ${base.question}` } }), {
    status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
  }));
  await expect(collect(live)).rejects.toMatchObject({ kind: 'upstream', message: '模型请求失败。' });
  expect(network).toHaveBeenCalledTimes(1);
});
