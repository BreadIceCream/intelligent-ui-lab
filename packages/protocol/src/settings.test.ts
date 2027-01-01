import { expect, it } from 'vitest';
import { defaultBaseURL, defaultModelSettings, isModelId, normalizeBaseURL, parseSettingsUpdate,
  validateSettingsTest, validateSettingsUpdate } from './settings';

it.each([
  ['  HTTPS://Provider.Example:443/openai/v2///  ', 'https://provider.example/openai/v2'],
  ['https://API.OPENAI.COM/v1/', defaultBaseURL],
  ['https://provider.example/', 'https://provider.example'],
  ['http://localhost:5000/v1/', 'http://localhost:5000/v1'],
  ['http://127.5.0.1:5000/v1/', 'http://127.5.0.1:5000/v1'],
  ['http://[::1]:5000/v1/', 'http://[::1]:5000/v1'],
])('规范化可用的 API 根地址 %s', (input, normalized) => {
  expect(normalizeBaseURL(input)).toBe(normalized);
  expect(parseSettingsUpdate({ ...defaultModelSettings(), baseURL: input })).toMatchObject({ baseURL: normalized });
});

it.each([
  'provider.example', 'https:provider.example', 'https:///provider.example', 'https://provider.example\\wrong',
  'https://user:password@provider.example/v1', 'https://@provider.example/v1', 'https://provider.example/v1?',
  'https://provider.example/v1?token=private', 'https://provider.example/v1#', 'https://provider.example/v1#private',
  'http://127.example/v1', 'http://127.0.0.1.example/v1', 'http://localhost.example/v1', 'http://[::2]/v1',
  'https://provider.examp\nle/v1', 'ftp://localhost/v1', 'https://provider.example/' + 'a'.repeat(2048),
  'https://provider.example/' + '字'.repeat(300),
])('拒绝无效的 API 根地址 %#', baseURL => {
  expect(normalizeBaseURL(baseURL)).toBeUndefined();
  expect(parseSettingsUpdate({ ...defaultModelSettings(), baseURL })).toBeNull();
});

it('空地址省略字段，命名空间模型 ID 不能包含跳转片段或 URL 转义', () => {
  const models = ['vendor/model.v2:32b', 'group/vendor/model'];
  expect(parseSettingsUpdate({ ...defaultModelSettings(), models, baseURL: '   ' }))
    .toEqual({ ...defaultModelSettings(), models });
  for (const model of ['vendor/../model', 'vendor/./model', 'vendor/%2e%2e', 'vendor//model', 'vendor/model/',
    'vendor\\model', 'vendor/model?query', 'vendor/model#fragment', '/vendor/model', 'https://vendor/model', 'sk-fake']) {
    expect(isModelId(model)).toBe(false);
  }
});

it('拒绝把新密钥混入公开地址或模型 ID', () => {
  const apiKey = 'fake-private-canary';
  const settings = { ...defaultModelSettings(), models: ['vendor/model'], apiKey };
  for (const bad of [{ baseURL: `https://provider.example/${apiKey}` },
    { baseURL: 'https://provider.example/%66ake-private-canary' }, { models: [`vendor/${apiKey}-extra`] }]) {
    expect(parseSettingsUpdate({ ...settings, ...bad })).toBeNull();
  }
});

it.each([
  [{ models: 'private-canary' }, 'models', '列表', undefined],
  [{ models: Array.from({ length: 65 }, (_, index) => `vendor/model-${index}`) }, 'models', '64', undefined],
  [{ models: ['private-canary', 'private-canary'] }, 'models', '列表中', 1],
  [{ models: ['demo', `private-canary-${'a'.repeat(128)}`] }, 'models', '128', 1],
  [{ models: ['demo', '../private-canary'] }, 'models', '斜杠分隔', 1],
  [{ baseURL: 'https://provider.example/v1?token=private-canary' }, 'baseURL', '查询参数', undefined],
  [{ baseURL: 'http://private-canary.example/v1' }, 'baseURL', '本机回环', undefined],
  [{ baseURL: 'https://private-canary@provider.example/v1' }, 'baseURL', '账号或密码', undefined],
  [{ apiKey: 'private-canary\n' }, 'apiKey', '可见 ASCII 字符', undefined],
  [{ repairEnabled: 'private-canary' }, 'repairEnabled', '是否启用', undefined],
  [{ repairModel: 'private-canary' }, 'repairModel', '已添加的模型', undefined],
  [{ repairReasoningEffort: 'private-canary' }, 'repairReasoningEffort', '推理强度', undefined],
  [{ 'private-canary': true }, 'request', '版本', undefined],
] as const)('设置诊断定位字段和模型行 %#', (overrides, field, detail, index) => {
  const value = { ...defaultModelSettings(), ...overrides };
  const result = validateSettingsUpdate(value);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.issue.field).toBe(field);
  expect(result.issue.index).toBe(index);
  expect(result.issue.message).toContain(detail);
  expect(JSON.stringify(result.issue)).not.toContain('private-canary');
  expect(parseSettingsUpdate(value)).toBeNull();
});

it.each([
  ['timeoutMs', 2147483648, '请求超时（毫秒）', '1 至 2147483647'],
  ['maxOutputTokens', -1, '最大输出 Token', '正整数'],
  ['repairMaxRequests', 1.5, '最多修复请求', '正整数'],
  ['repairMaxRequests', 1e20, '最多修复请求', '数值过大'],
  ['repairMaxTargets', 4, '每批修复目标', '1 至 3'],
  ['repairTimeoutMs', 0, '修复超时（毫秒）', '正整数'],
  ['repairMaxOutputTokens', 'private-canary', '修复最大输出 Token', '正整数'],
] as const)('用表单上的名称和有效范围解释 %s', (field, value, label, cause) => {
  const result = validateSettingsUpdate({ ...defaultModelSettings(), [field]: value });
  expect(result).toEqual({ ok: false, issue: { field, message: expect.stringContaining(label) } });
  expect(!result.ok && result.issue.message).toContain(cause);
  expect(JSON.stringify(result)).not.toContain('private-canary');
});

it('试连使用相同的模型、地址和密钥规则，返回规范化的操作', () => {
  const input = { action: 'test', model: 'vendor/demo', baseURL: ' HTTPS://Provider.Example:443/v1/ ' };
  expect(validateSettingsTest(input)).toEqual({ ok: true, value: { ...input, baseURL: 'https://provider.example/v1' } });
  for (const [overrides, field, detail] of [[{ model: 'vendor/../private-canary' }, 'model', '斜杠分隔'],
    [{ baseURL: 'https://private-canary@provider.example/v1' }, 'baseURL', '账号或密码'],
    [{ apiKey: 'private-canary\n' }, 'apiKey', '可见 ASCII 字符'],
    [{ 'private-canary': 'unknown' }, 'request', '版本']] as const) {
    const result = validateSettingsTest({ ...input, ...overrides });
    expect(result).toEqual({ ok: false, issue: { field, message: expect.stringContaining(detail) } });
    expect(JSON.stringify(result)).not.toContain('private-canary');
  }
});
