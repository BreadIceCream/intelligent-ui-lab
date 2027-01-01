import { defaultBaseURL, invalidSettingsRequest, isApiKey, normalizeBaseURL, validateSettingsTest, validateSettingsUpdate,
  type KeyReuse, type PublicSettings, type SettingsIssue } from '@iui/protocol';
import OpenAI from 'openai';
import { importSettings, readSettings, readStoredApiKey, saveSettings } from './config';
import { createProviderClient } from './openai-client';
import { EndpointKeyRequiredError, SettingsInputError } from './settings-store';

type Reply = { status: number; body: PublicSettings | { ok: true } | { error: string; field: string; index?: number } };
const failure = (status: number, error: string, field: string, index?: number): Reply => ({
  status, body: { error, field, ...(index !== undefined && { index }) },
});
const invalid = ({ field, message, index }: SettingsIssue) => failure(400, message, field, index);
const invalidReuse = () => failure(400, '密钥复用确认与当前地址或密钥选项不符，请重新确认或填写新的 API 密钥。', 'apiKey');

// Only return the public projection, even if the persistence adapter later adds private fields.
function publicReply(settings: PublicSettings): Reply {
  const { hasApiKey, canImport, models, baseURL, keyRevision, maxOutputTokens, timeoutMs, repairEnabled, repairModel,
    repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } = settings;
  return { status: 200, body: { hasApiKey, canImport, models, baseURL, keyRevision, maxOutputTokens, timeoutMs, repairEnabled,
    repairModel, repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } };
}

async function testAccess(model: string, apiKey: string, baseURL: string, signal: AbortSignal): Promise<Reply> {
  try {
    const sdk = createProviderClient(apiKey, { baseURL, timeoutMs: 12000 });
    // No completion, prompt or cached test result. This endpoint checks metadata access only.
    const result = await sdk.models.retrieve(model, { signal });
    if (result.object !== 'model' || !result.id) {
      return failure(502, '没有收到有效的模型信息。请确认 API 根地址支持查询模型。', 'baseURL');
    }
    return { status: 200, body: { ok: true } };
  } catch (error) {
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    if (status === 401) return failure(401, '密钥验证失败，请检查 API 密钥。', 'apiKey');
    if (status === 403) return failure(403, '密钥没有读取模型的权限，请检查模型服务的授权设置。', 'apiKey');
    if (status === 404) return failure(403, '模型服务未找到该模型，请检查模型 ID 和 API 根地址。', 'model');
    if (status === 429) return failure(429, '模型服务限制了请求，请稍后重试。', 'request');
    if (error instanceof OpenAI.APIConnectionTimeoutError) return failure(502, '连接模型服务超时，请检查 API 根地址和网络。', 'baseURL');
    return failure(502, '无法连接模型服务，请检查 API 根地址和网络后重试。', 'baseURL');
  }
}

function isReuse(value: unknown): value is KeyReuse {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const { from, to, revision } = value as Record<string, unknown>;
  return typeof from === 'string' && typeof to === 'string' && typeof revision === 'string' &&
    from !== to && normalizeBaseURL(from) === from && normalizeBaseURL(to) === to && /^[a-f0-9]{64}$/.test(revision);
}

export async function handleSettings(input: unknown, signal: AbortSignal): Promise<Reply> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid(invalidSettingsRequest);
  const { reuseKey, ...operation } = input as Record<string, unknown>;
  const { action, value } = operation;
  if (reuseKey !== undefined && action !== 'test' && action !== 'save') return invalid(invalidSettingsRequest);
  if (reuseKey !== undefined && !isReuse(reuseKey)) return invalidReuse();
  const count = Object.keys(operation).length;
  try {
    if (action === 'read' && count === 1) return publicReply(await readSettings());
    if (action === 'import' && count === 1) return publicReply(await importSettings());
    if (action === 'save' && count === 2 && 'value' in operation) {
      const parsed = validateSettingsUpdate(value);
      if (!parsed.ok) return invalid(parsed.issue);
      const settings = parsed.value;
      if (reuseKey && (settings.apiKey !== undefined || reuseKey.to !== (settings.baseURL ?? defaultBaseURL))) return invalidReuse();
      return publicReply(await (reuseKey ? saveSettings(settings, reuseKey) : saveSettings(settings)));
    }
    if (action === 'test') {
      const parsed = validateSettingsTest(operation);
      if (!parsed.ok) return invalid(parsed.issue);
      const { model, apiKey, baseURL } = parsed.value;
      const endpoint = baseURL ?? defaultBaseURL;
      if (reuseKey && (apiKey !== undefined || reuseKey.to !== endpoint)) return invalidReuse();
      if (apiKey !== undefined) return await testAccess(model, apiKey, endpoint, signal);
      const key = reuseKey ? await readStoredApiKey(endpoint, reuseKey) : await readStoredApiKey(endpoint);
      if (!isApiKey(key)) {
        if (reuseKey) return invalid(new EndpointKeyRequiredError(true).issue);
        return failure(400, '当前地址没有可用的 API 密钥。请填写密钥，切换地址时也可确认复用。', 'apiKey');
      }
      const check = validateSettingsTest({ ...parsed.value, apiKey: key });
      if (!check.ok) return invalid(check.issue);
      return await testAccess(model, key, endpoint, signal);
    }
    return invalid(invalidSettingsRequest);
  } catch (error) {
    if (error instanceof SettingsInputError) return invalid(error.issue);
    return failure(500, action === 'import' ? '无法导入，请检查旧配置是否完整有效。' : '无法读写本机设置，请检查当前用户的文件权限。', 'request');
  }
}
