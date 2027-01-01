import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepairConfig } from '../config';
import { canRequestRepair, requestRepair, type RepairInput } from './provider';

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
const properties = {
  id: 'properties-35-45', kind: 'properties', source: '记忆, memory', available: ['memory', 'rerank'],
  required: ['memory'], problem: '简写字段引用了未声明的状态。', context: { before: '模式名称', after: '重排' },
} satisfies RepairInput;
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

it('uses the repair model and its own explicit reasoning effort', async () => {
  const repair = { ...config, model: 'vendor/gpt-6-luna', baseURL: 'https://provider.example/tenant/v1', reasoningEffort: 'low' } as const;
  fetchMock.mockResolvedValueOnce(successfulText(JSON.stringify({ repairs: [repaired] })));
  await expect(requestRepair(repair, apiKey, question, [expression], new AbortController().signal)).resolves.toMatchObject({ repairs: [repaired] });
  expect(fetchMock).toHaveBeenCalledOnce();
  const request = new Request(...fetchMock.mock.calls[0]);
  expect(request.url).toBe(`${repair.baseURL}/responses`);
  expect(request.redirect).toBe('error');
  expect(request.headers.get('authorization')).toBe(`Bearer ${apiKey}`);
  const body = await request.json();
  expect(body).toMatchObject({ model: repair.model, reasoning: { effort: 'low' }, store: false, stream: false });
  expect(JSON.parse(body.input)).not.toHaveProperty('reasoningEffort');
});

it('preflights the configured repair effort without sending an incompatible request', async () => {
  const repair = { ...config, model: 'gpt-6-luna', reasoningEffort: 'minimal' } as unknown as RepairConfig;
  expect(canRequestRepair(repair, apiKey, question, [expression])).toBe(false);
  await expect(requestRepair(repair, apiKey, question, [expression], new AbortController().signal))
    .rejects.toMatchObject({ kind: 'unsupportedEffort' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  ['reasoning.effort', true, 'unsupportedEffort'],
  ['reasoning.effort', false, 'upstream'],
  ['text.format', true, 'upstream'],
] as const)('classifies rejected repair effort from structured upstream errors (%s, %s)', async (param, selected, kind) => {
  const repair = { ...config, model: 'gpt-6-luna', ...(selected && { reasoningEffort: 'low' as const }) };
  fetchMock.mockResolvedValueOnce(Response.json({ error: { param, message: `${apiKey} ${privateText}` } }, { status: 400 }));
  const error = await requestRepair(repair, apiKey, question, [expression], new AbortController().signal).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ kind });
  if (kind === 'unsupportedEffort') {
    expect(error).toMatchObject({ message: '修复模型不接受所选推理强度。请在设置中选择其他档位。' });
  }
  expect(String(error)).not.toContain(apiKey);
  expect(String(error)).not.toContain(privateText);
  expect(fetchMock).toHaveBeenCalledOnce();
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
  expect(data).not.toHaveProperty('reasoning');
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

it('projects an authorized property fragment and only its neighboring keys into a mixed SDK request', async () => {
  const reference: RepairInput = {
    id: 'reference-49-56', kind: 'reference', source: 'missing', available: ['note'], required: [], problem: '未声明的状态。',
  };
  const repairs = [{ id: properties.id, replacement: '记忆: memory' }, repaired, { id: reference.id, replacement: 'note' }];
  fetchMock.mockResolvedValueOnce(successfulText(JSON.stringify({ repairs })));
  const internal = { ...properties, context: { ...properties.context, value: apiKey, toJSON: () => apiKey }, start: 35 };
  const other = { ...reference, context: { before: apiKey } };
  await expect(request([internal, expression, other])).resolves.toEqual({ repairs, usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(body.input)).toEqual({ question, targets: [properties, expression, reference] });
  expect(JSON.stringify(body)).not.toContain(apiKey);
  expect(body.instructions).toContain('两者合为一组键值');
  expect(body.instructions).not.toMatch(/记忆|memory|rerank/);
  expect(body.instructions).toContain('普通读取');
  expect(body.text.format).toMatchObject({ strict: true, schema: { properties: { repairs: {
    minItems: 3, maxItems: 3,
    items: { anyOf: [
      { additionalProperties: false, required: ['id', 'replacement'], properties: {
        id: { enum: [reference.id] }, replacement: { enum: ['note', null] },
      } },
      { additionalProperties: false, required: ['id', 'replacement'], properties: {
        id: { enum: [properties.id, expression.id] }, replacement: { type: ['string', 'null'], minLength: 1, maxLength: 1000 },
      } },
    ] },
  } } } });
});

it.each(['记忆: memory, 重排: rerank', null])('accepts a local property mapping or abstention (%s)', async replacement => {
  const target: RepairInput = { ...properties, source: '记忆, 重排', required: [], context: { after: '状态 1' } };
  const repairs = [{ id: target.id, replacement }];
  fetchMock.mockResolvedValueOnce(successfulText(JSON.stringify({ repairs })));
  await expect(request([target])).resolves.toEqual({ repairs, usage });
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(body.input)).toEqual({ question, targets: [target] });
});

it.each([
  { source: ' ' }, { source: '{记忆, memory}' }, { available: [] }, { available: ['memory', 'memory'] },
  { required: ['other'] }, { required: ['memory', 'memory'] },
  { context: { after: '𐐀'.repeat(33) } }, { context: { before: '模式\u200e名称' } },
  { context: { before: 'constructor' } }, { context: { after: 'toJSON' } },
  { context: { before: apiKey } }, { context: { after: 'sk-test_fakecredential01234' } },
])('rejects an unsafe property request before using the SDK (%#)', async override => {
  await expect(request([{ ...properties, ...override }])).rejects.toMatchObject({ kind: 'invalidInput' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([' ', '```js\n记忆: memory\n```', '{记忆: memory}', '名'.repeat(1001), apiKey])(
  'rejects a property response outside the fragment format (%#)', async replacement => {
    fetchMock.mockResolvedValueOnce(successfulText(JSON.stringify({ repairs: [{ id: properties.id, replacement }] })));
    await expect(request([properties])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
  },
);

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

it('reads the single final repair JSON after an explicit commentary message', async () => {
  const commentary = { ...message(outputText('这是一条过程消息。')), id: 'private-commentary-id', phase: 'commentary' };
  const final = { ...message(outputText(JSON.stringify({ repairs: [repaired] }))), phase: 'final_answer' };
  fetchMock.mockResolvedValueOnce(response([{ type: 'reasoning', summary: [], id: 'rs_1' }, commentary, final]));
  await expect(request()).resolves.toEqual({ repairs: [repaired], usage });
});

it.each(['unknown', 'commentary'] as const)('rejects a repair response with only a %s message', async phase => {
  fetchMock.mockResolvedValueOnce(response([{ ...message(outputText(JSON.stringify({ repairs: [repaired] }))), phase }]));
  await expect(request()).rejects.toMatchObject({ kind: 'invalidOutput', usage });
});

it('rejects a refusal in repair commentary even when a final JSON message is present', async () => {
  const commentary = { ...message({ type: 'refusal', refusal: privateText }), id: 'private-commentary-id', phase: 'commentary' };
  const final = { ...message(outputText(JSON.stringify({ repairs: [repaired] }))), phase: 'final_answer' };
  fetchMock.mockResolvedValueOnce(response([commentary, final]));
  await expect(request()).rejects.toMatchObject({ kind: 'refused', usage, message: expect.not.stringContaining(privateText) });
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

it('preflights the projected fields and leaves valid mixed input untouched', () => {
  const toJSON = vi.fn(() => apiKey);
  const internal = { ...properties, context: { ...properties.context, value: apiKey, toJSON }, start: 35 };
  expect(canRequestRepair(config, apiKey, '字'.repeat(500), [expression, internal, label])).toBe(true);
  expect(internal.context).toEqual({ ...properties.context, value: apiKey, toJSON });
  expect(toJSON).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('rejects whole batches with credentials, unknown kinds, or excess input during preflight', () => {
  const unknownKind = { ...properties, kind: 'other' } as unknown as RepairInput;
  const invalidTargets = [
    [], [expression, expression], [expression, unknownKind],
    [expression, { ...properties, source: apiKey }],
    [expression, { ...properties, context: { after: 'sk-test_fakecredential01234' } }],
    [expression, { ...properties, source: '字'.repeat(1001) }],
  ];
  for (const targets of invalidTargets) expect(canRequestRepair(config, apiKey, question, targets)).toBe(false);
  expect(canRequestRepair(config, apiKey, `key = ${apiKey}`, [expression])).toBe(false);
  expect(canRequestRepair(config, apiKey, '字'.repeat(501), [expression])).toBe(false);
  expect(canRequestRepair({ ...config, maxTargets: 1 }, apiKey, question, [expression, label])).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('rechecks projected fields before dispatch after a previously successful preflight', async () => {
  const target = { ...properties, context: { ...properties.context } };
  expect(canRequestRepair(config, apiKey, question, [target])).toBe(true);
  target.context.after = apiKey;
  await expect(request([target])).rejects.toMatchObject({ kind: 'invalidInput', message: '局部修复输入超出允许范围。' });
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
