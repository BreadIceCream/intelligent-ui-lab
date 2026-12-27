import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepairConfig } from '../config';
import { requestRepair, type RepairInput } from './provider';

const config: RepairConfig = { model: 'repair-model', timeoutMs: 1000, maxOutputTokens: 852, maxTargets: 3 };
const apiKey = 'fake-private-key-canary';
const privateText = 'private upstream detail';
const question = '把摄氏温度换算成华氏温度。';
const expression: RepairInput = {
  id: 'expression-10-18', kind: 'expression', source: 'c * +', available: ['c'], required: ['c'], problem: '表达式语法错误',
};
const label: RepairInput = {
  id: 'label-25-25', kind: 'label', source: '<Slider>', available: [], required: [], problem: '缺少必要显示标签',
};
const repaired = { id: expression.id, replacement: 'c * 1.8 + 32' };
const omitted = { id: label.id, replacement: null };
const usage = { input_tokens: 81, output_tokens: 17 };
const fetchMock = vi.fn<typeof fetch>();

function message(...content: unknown[]) {
  return { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content };
}

function outputText(text: string) {
  return { type: 'output_text', text, annotations: [] };
}

function response(output: unknown[], extra: Record<string, unknown> = {}) {
  return Response.json({ id: 'resp_1', object: 'response', status: 'completed', error: null, output, usage, ...extra });
}

function successfulText(text: string) {
  return response([message(outputText(text))]);
}

function request(targets: readonly RepairInput[] = [expression], signal = new AbortController().signal) {
  return requestRepair(config, apiKey, question, targets, signal);
}

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error(privateText));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([{}, { timeoutMs: 1000 }, { maxOutputTokens: 500 }] as const)(
  'accepts optional SDK limits %o', async limits => {
    fetchMock.mockResolvedValueOnce(response([message(outputText(JSON.stringify({ repairs: [repaired] })))]));
    await requestRepair({ model: config.model, maxTargets: 3, ...limits }, apiKey, question, [expression], new AbortController().signal);
    const sent = await new Request(...fetchMock.mock.calls[0]).json();
    if ('maxOutputTokens' in limits) expect(sent.max_output_tokens).toBe(limits.maxOutputTokens);
    else expect(sent).not.toHaveProperty('max_output_tokens');
  },
);

it('uses a dedicated SDK request with an exact target schema and only the required context', async () => {
  vi.stubEnv('OPENAI_BASE_URL', 'https://unexpected.invalid/v1');
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'Authorization: Bearer alternate\nX-Secret: not-for-repair');
  fetchMock.mockResolvedValueOnce(response([
    { type: 'reasoning', summary: [], id: 'rs_1' },
    message(outputText(JSON.stringify({ repairs: [omitted, repaired] }))),
  ]));

  const internal = { ...expression, state: { c: 30 }, answerSource: 'other source not needed for repair' };
  await expect(request([internal, label])).resolves.toEqual({ repairs: [omitted, repaired], usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  const sent = new Request(url, init);
  expect(sent.url).toBe('https://api.openai.com/v1/responses');
  expect(sent.redirect).toBe('error');
  expect(sent.method).toBe('POST');
  expect(sent.headers.get('authorization')).toBe(`Bearer ${apiKey}`);
  expect(sent.headers.get('x-secret')).toBeNull();
  const data = await sent.json();
  expect(data).toMatchObject({ model: 'repair-model', store: false, stream: false, max_output_tokens: 852 });
  expect(data).not.toHaveProperty('tools');
  expect(data).not.toHaveProperty('previous_response_id');
  expect(data.instructions).toContain('不可信数据');
  expect(JSON.parse(data.input)).toEqual({ question, targets: [expression, label] });
  expect(JSON.stringify(data)).not.toContain(apiKey);
  expect(data.text.format).toEqual({
    type: 'json_schema', name: 'ui_repairs', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['repairs'],
      properties: {
        repairs: { type: 'array', minItems: 2, maxItems: 2, items: {
          type: 'object', additionalProperties: false, required: ['id', 'replacement'],
          properties: {
            id: { type: 'string', enum: [expression.id, label.id] },
            replacement: { type: ['string', 'null'], minLength: 1, maxLength: 1000 },
          },
        } },
      },
    },
  });
});

it.each([
  '', '{"repairs":[]}', '{"repairs":null}', '{"repairs":[{"id":"expression-10-18","replacement":false}]}',
  '{"repairs":[{"id":"unrequested","replacement":null}]}', '{"repairs":[{"id":"expression-10-18"}]}',
  '{"repairs":[{"id":"expression-10-18","replacement":null,"start":10}]}',
  '{"repairs":[{"id":"expression-10-18","replacement":null}],"repairs":[]}',
  String.raw`{"repairs":[{"id":"expression-10-18","\u0069d":"expression-10-18","replacement":null}]}`,
  '{"repairs":[{"id":"expression-10-18","replacement":null,"replacement":"c"}]}',
  JSON.stringify({ repairs: [{ ...repaired, replacement: '```js\nc\n```' }] }),
  '{"repairs":[{"id":"expression-10-18","replacement":"c"}]} trailing',
  JSON.stringify({ repairs: [{ ...repaired, replacement: 'c'.repeat(1001) }] }),
  JSON.stringify({ repairs: [{ ...repaired, replacement: apiKey }] }),
])('rejects malformed, oversized, or unsafe response text %#', async text => {
  fetchMock.mockResolvedValueOnce(successfulText(text));
  await expect(request()).rejects.toMatchObject({ kind: 'invalidOutput', usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('rejects duplicate IDs and oversized, multiline or markup labels', async () => {
  for (const repairs of [[repaired, repaired], [repaired, { ...omitted, replacement: '标题\n另一行' }],
    [repaired, { ...omitted, replacement: '<b>标题</b>' }], [repaired, { ...omitted, replacement: '名'.repeat(81) }]]) {
    fetchMock.mockResolvedValueOnce(successfulText(JSON.stringify({ repairs })));
    await expect(request([expression, label])).rejects.toMatchObject({ kind: 'invalidOutput' });
  }
});

it('accepts escaped plain text and whitespace within the strict shape', async () => {
  fetchMock.mockResolvedValueOnce(successfulText(String.raw` {
    "repairs": [ { "replacement": "会员 \u2116 2", "id": "label-25-25" } ]
  } `));
  await expect(request([label])).resolves.toMatchObject({ repairs: [{ id: label.id, replacement: '会员 № 2' }] });
});

it.each([
  [response([message({ type: 'refusal', refusal: privateText })]), 'refused'],
  [response([message(outputText('{"repairs":['))], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), 'incomplete'],
  [response([message(outputText(JSON.stringify({ repairs: [repaired] }))), { type: 'custom_tool_call' }]), 'invalidOutput'],
])('reports a sanitized upstream result failure (%#)', async (body, kind) => {
  fetchMock.mockResolvedValueOnce(body);
  await expect(request()).rejects.toMatchObject({ kind, usage, message: expect.not.stringContaining(privateText) });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('uses no retries and does not forward SDK error details', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: { message: `${apiKey} ${privateText}` } }, { status: 500 }));
  const failure = request();
  await expect(failure).rejects.toMatchObject({ kind: 'upstream', message: '局部修复请求失败。' });
  await expect(failure).rejects.not.toHaveProperty('cause');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('makes no request for over-budget, duplicate or credential-bearing input', async () => {
  await expect(request([])).rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(request([expression, expression])).rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(request([expression, label, { ...label, id: 'third' }, { ...label, id: 'fourth' }]))
    .rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(request([{ ...expression, source: 'x'.repeat(1001) }])).rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(request([{ ...expression, source: '"sk-test_fakecredential01234"' }])).rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(request([{ ...expression, available: ['globalThis.document'] }])).rejects.toMatchObject({ kind: 'invalidInput' });
  await expect(requestRepair(config, apiKey, `key = ${apiKey}`, [expression], new AbortController().signal))
    .rejects.toMatchObject({ kind: 'invalidInput', message: '局部修复输入超出允许范围。' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('propagates cancellation to the request and avoids an already cancelled request', async () => {
  const cancel = new AbortController();
  let sent: AbortSignal | null | undefined;
  fetchMock.mockImplementation((_, init) => new Promise((_resolve, reject) => {
    sent = init?.signal;
    sent?.addEventListener('abort', () => reject(new Error(privateText)), { once: true });
  }));
  const running = request([expression], cancel.signal);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  cancel.abort(new Error(apiKey));
  await expect(running).rejects.toMatchObject({ kind: 'cancelled', message: '局部修复请求已取消。' });
  expect(sent?.aborted).toBe(true);
  await expect(request([expression], cancel.signal)).rejects.toMatchObject({ kind: 'cancelled' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('uses the independent SDK timeout', async () => {
  fetchMock.mockImplementation((_, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException(privateText, 'AbortError')), { once: true });
  }));
  await expect(requestRepair({ ...config, timeoutMs: 30 }, apiKey, question, [expression], new AbortController().signal))
    .rejects.toMatchObject({ kind: 'timeout', message: '局部修复请求超时。' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
