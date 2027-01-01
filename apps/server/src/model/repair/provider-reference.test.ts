import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepairConfig } from '../config';
import { requestRepair, type RepairInput } from './provider';

const config: RepairConfig = { model: 'offline-repair', maxTargets: 3 };
const secret = 'fake-reference-auth-canary';
const question = '整理实验记录与成本。';
const reference: RepairInput = {
  id: 'reference-10-15', kind: 'reference', source: '备注: missing',
  available: ['note', '说明'], required: [], problem: '对象字段引用了未声明的状态。',
};
const otherReference: RepairInput = {
  ...reference, id: 'reference-28-34', source: '费用', available: ['cost'],
};
const expression: RepairInput = {
  id: 'expression-51-55', kind: 'expression', source: 'x +', available: ['x'], required: ['x'], problem: '缺少运算项。',
};
const label: RepairInput = {
  id: 'label-61-61', kind: 'label', source: '<Slider>', available: [], required: [], problem: '缺少显示标签。',
};
const usage = { input_tokens: 11, output_tokens: 7 };
const fetchMock = vi.fn<typeof fetch>();

function response(repairs: Array<{ id: string; replacement: string | null }>) {
  return Response.json({
    id: 'resp_fake', object: 'response', status: 'completed', error: null, usage,
    output: [{
      id: 'msg_fake', type: 'message', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify({ repairs }), annotations: [] }],
    }],
  });
}

function request(targets: readonly RepairInput[], signal = new AbortController().signal) {
  return requestRepair(config, secret, question, targets, signal);
}

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error('offline SDK replacement was not configured'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it('binds the exact reference names to its own schema branch in a mixed repair request', async () => {
  const repairs = [
    { id: label.id, replacement: '用量' },
    { id: reference.id, replacement: '说明' },
    { id: expression.id, replacement: 'x + 1' },
  ];
  fetchMock.mockResolvedValueOnce(response(repairs));

  const internal = { ...reference, state: { note: '用户输入' }, answerSource: '完整回答', credentials: secret };
  await expect(request([internal, expression, label])).resolves.toEqual({ repairs, usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const sent = new Request(...fetchMock.mock.calls[0]);
  const body = await sent.json();
  expect(sent.url).toBe('https://api.openai.com/v1/responses');
  expect(sent.headers.get('Authorization')).toBe(`Bearer ${secret}`);
  expect(body).toMatchObject({ model: config.model, store: false, stream: false });
  expect(JSON.parse(body.input)).toEqual({ question, targets: [reference, expression, label] });
  expect(body.instructions).toContain('reference');
  expect(body.text.format).toMatchObject({ type: 'json_schema', strict: true, name: 'ui_repairs' });
  expect(body.text.format.schema.properties.repairs).toMatchObject({
    minItems: 3, maxItems: 3, items: { anyOf: expect.arrayContaining([
      expect.objectContaining({ properties: {
        id: { type: 'string', enum: [reference.id] },
        replacement: { type: ['string', 'null'], enum: ['note', '说明', null] },
      } }),
      expect.objectContaining({ properties: {
        id: { type: 'string', enum: [expression.id, label.id] },
        replacement: { type: ['string', 'null'], minLength: 1, maxLength: 1000 },
      } }),
    ]) },
  });
});

it('permits an explicit abstention and up to thirty-two distinct names', async () => {
  const target = { ...reference, available: Array.from({ length: 32 }, (_, index) => `field${index}`) };
  const repairs = [{ id: target.id, replacement: null }];
  fetchMock.mockResolvedValueOnce(response(repairs));
  await expect(request([target])).resolves.toEqual({ repairs, usage });
  const { text } = await new Request(...fetchMock.mock.calls[0]).json();
  expect(text.format.schema.properties.repairs.items.properties.replacement.enum).toEqual([...target.available, null]);
});

it.each(['price', '42', '"可用"', 'false', null])('accepts a scoped binding or scalar for a missing read: %s', async replacement => {
  const target: RepairInput = { ...reference, source: 'prcie', available: ['price'], allowLiteral: true };
  const repairs = [{ id: target.id, replacement }];
  fetchMock.mockResolvedValueOnce(response(repairs));
  await expect(request([target])).resolves.toEqual({ repairs, usage });
  const { input, text } = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(input).targets).toEqual([target]);
  expect(text.format.schema.properties.repairs.items.properties.replacement).toEqual({
    type: ['string', 'null'], minLength: 1, maxLength: 1000,
  });
});

it.each(['setPrice', 'price + 1', 'price()', '0; price', 'Infinity', '1e309', '{value: 2}'])('拒绝扩张单个读取范围的候选 %s', async replacement => {
  const target: RepairInput = { ...reference, source: 'prcie', available: ['price'], allowLiteral: true };
  fetchMock.mockResolvedValueOnce(response([{ id: target.id, replacement }]));
  await expect(request([target])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
});

it.each(['cost', ' note', 'note ', 'Note', 'note + ""', 'globalThis.note'])('rejects the entire mixed result when a reference returns %s', async invalid => {
  fetchMock.mockResolvedValueOnce(response([
    { id: otherReference.id, replacement: 'cost' },
    { id: reference.id, replacement: invalid },
  ]));
  await expect(request([reference, otherReference])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('rejects invalid reference input before making an SDK request', async () => {
  for (const override of [
    { available: [] }, { available: ['note', 'note'] }, { available: ['object.note'] },
    { available: Array.from({ length: 33 }, (_, index) => `field${index}`) }, { required: ['note'] },
    { source: ' ' }, { source: secret },
  ]) {
    await expect(request([{ ...reference, ...override }])).rejects.toMatchObject({ kind: 'invalidInput' });
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it('checks candidates against the names actually sent even if the caller mutates its target', async () => {
  const available = ['note'];
  fetchMock.mockImplementationOnce(async () => {
    available[0] = 'late';
    return response([{ id: reference.id, replacement: 'late' }]);
  });
  await expect(request([{ ...reference, available }])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
  const { input } = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(input).targets[0].available).toEqual(['note']);
});

it('discards a valid reference candidate if the SDK call has already been cancelled', async () => {
  const cancel = new AbortController();
  fetchMock.mockImplementationOnce(async () => {
    cancel.abort();
    return response([{ id: reference.id, replacement: 'note' }]);
  });
  await expect(request([reference], cancel.signal)).rejects.toMatchObject({ kind: 'cancelled' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
