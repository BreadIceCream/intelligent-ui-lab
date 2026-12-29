import { optionRepairProblem } from '@iui/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepairConfig } from '../config';
import { canRequestRepair, requestRepair, type RepairInput } from './provider';

const config: RepairConfig = { model: 'offline-repair', maxTargets: 3 };
const apiKey = 'fake-option-auth-canary';
const question = '选择展示颜色。';
const option: RepairInput = {
  id: 'option-16-24', kind: 'option', source: 'violet_2', available: ['选项 青', '选项 紫'], required: [],
  problem: optionRepairProblem,
};
const reference: RepairInput = {
  id: 'reference-26-34', kind: 'reference', source: 'absent', available: ['color'], required: [], problem: '引用缺名。',
};
const expression: RepairInput = {
  id: 'expression-40-47', kind: 'expression', source: 'x +', available: ['x'], required: ['x'], problem: '缺少操作数。',
};
const usage = { input_tokens: 7, output_tokens: 3 };
const fetchMock = vi.fn<typeof fetch>();

function respond(repairs: { id: string; replacement: unknown }[]) {
  fetchMock.mockResolvedValueOnce(Response.json({
    status: 'completed', error: null, usage,
    output: [{ type: 'message', status: 'completed', role: 'assistant', content: [{
      type: 'output_text', text: JSON.stringify({ repairs }),
    }] }],
  }));
}

function request(targets: readonly RepairInput[]) {
  return requestRepair(config, apiKey, question, targets, new AbortController().signal);
}

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error('offline SDK replacement was not configured'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it('sends only projected option context and an exact nullable enum in a standalone request', async () => {
  const repairs = [{ id: option.id, replacement: '选项 紫' }];
  respond(repairs);
  const internal = { ...option, userState: { selected: apiKey }, panel: '<State secret>', onChange: 'setColor(value)' };
  expect(canRequestRepair(config, apiKey, question, [internal])).toBe(true);
  await expect(request([internal])).resolves.toEqual({ repairs, usage });
  expect(fetchMock).toHaveBeenCalledOnce();
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(body.input)).toEqual({ question, targets: [option] });
  expect(JSON.stringify(body)).not.toContain(apiKey);
  expect(body.instructions).toContain('逐字返回一个已有标签');
  expect(body.instructions).not.toMatch(/violet_2|选项 青|选项 紫/);
  expect(body.text.format).toEqual({
    type: 'json_schema', name: 'ui_repairs', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['repairs'], properties: { repairs: {
        type: 'array', minItems: 1, maxItems: 1, items: {
          type: 'object', required: ['id', 'replacement'], additionalProperties: false, properties: {
            id: { type: 'string', enum: [option.id] }, replacement: { type: ['string', 'null'], enum: [...option.available, null] },
          },
        },
      } },
    },
  });
});

it('keeps option and reference enums distinct in a mixed batch with a code repair', async () => {
  const repairs = [{ id: expression.id, replacement: 'x + 2' }, { id: option.id, replacement: null },
    { id: reference.id, replacement: 'color' }];
  respond(repairs);
  await expect(request([option, reference, expression])).resolves.toEqual({ repairs, usage });
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(body.instructions).toContain('reference 可以是普通读取');
  expect(body.instructions).toContain('option 的 source');
  const { repairs: schema } = body.text.format.schema.properties;
  expect(schema).toMatchObject({ minItems: 3, maxItems: 3, items: { anyOf: [
    { properties: { id: { enum: [option.id] }, replacement: { enum: [...option.available, null] } } },
    { properties: { id: { enum: [reference.id] }, replacement: { enum: [...reference.available, null] } } },
    { properties: { id: { enum: [expression.id] }, replacement: { minLength: 1, maxLength: 1000 } } },
  ] } });
});

it('accepts the maximum identifier, label, and option count at preflight', async () => {
  const longLabel = '𐐀'.repeat(32);
  const target = { ...option, source: `A${'_'.repeat(31)}`,
    available: [longLabel, ...Array.from({ length: 15 }, (_, index) => `模式 ${index}`)] };
  expect(canRequestRepair(config, apiKey, question, [target])).toBe(true);
  const repairs = [{ id: option.id, replacement: longLabel }];
  respond(repairs);
  await expect(request([target])).resolves.toEqual({ repairs, usage });
});

it.each([
  { source: '' }, { source: '2violet' }, { source: 'éclair' }, { source: 'violet.value' },
  { source: 'violet\n' }, { source: 'a'.repeat(33) }, { source: apiKey },
  { source: 'sk-test_fakecredential01234' },
  { available: ['一个'] }, { available: Array.from({ length: 17 }, (_, index) => `标签 ${index}`) },
  { available: ['重复', '重复'] }, { available: ['正常', ''] }, { available: ['正常', ' 标签'] },
  { available: ['正常', '标签 '] }, { available: ['正常', '分\n行'] }, { available: ['正常', '分\u2028行'] },
  { available: ['正常', '控制\u0085符'] }, { available: ['正常', '格式\u200e符'] },
  { available: ['正常', '标签<'] }, { available: ['正常', '标签>'] },
  { available: ['正常', '𐐀'.repeat(33)] }, { available: ['正常', 'Bearer fakecredential0123456789'] },
  { available: ['正常', apiKey] }, { available: Array<string>(2) },
  { required: ['state'] }, { context: { after: '字段' } }, { problem: '任意说明' },
])('rejects an invalid or private option before an SDK request (%#)', async override => {
  const target = { ...option, ...override };
  expect(canRequestRepair(config, apiKey, question, [reference, target])).toBe(false);
  await expect(request([reference, target])).rejects.toMatchObject({ kind: 'invalidInput', message: '局部修复输入超出允许范围。' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([0, '0', 'violet_2', 'color', ' 选项 紫', '选项 紫 ', 'choose("选项 紫")', apiKey])(
  'rejects the entire mixed result if an option response does not exactly match its own enum (%#)', async replacement => {
    respond([{ id: reference.id, replacement: 'color' }, { id: option.id, replacement }]);
    await expect(request([reference, option])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
    expect(fetchMock).toHaveBeenCalledOnce();
  },
);
