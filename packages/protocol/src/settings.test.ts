import { expect, it } from 'vitest';
import { defaultBaseURL, defaultModelSettings, isModelId, normalizeBaseURL, parseSettingsUpdate } from './settings';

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
