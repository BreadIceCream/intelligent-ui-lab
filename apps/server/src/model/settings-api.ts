import { defaultBaseURL, includesApiKey, isApiKey, isModelId, normalizeBaseURL, parseSettingsUpdate, type PublicSettings } from '@iui/protocol';
import OpenAI from 'openai';
import { importSettings, readSettings, readStoredApiKey, saveSettings } from './config';
import { createProviderClient } from './openai-client';
import { EndpointKeyRequiredError } from './settings-store';

type Reply = { status: number; body: PublicSettings | { ok: true } | { error: string } };
const failure = (status: number, error: string): Reply => ({ status, body: { error } });
const invalidAddress = 'API 根地址须使用 HTTPS 或本机回环 HTTP，且不能包含凭据、查询串或片段。';

// Only return the public projection, even if the persistence adapter later adds private fields.
function publicReply(settings: PublicSettings): Reply {
  const { hasApiKey, canImport, models, baseURL, maxOutputTokens, timeoutMs, repairEnabled, repairModel,
    repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } = settings;
  return { status: 200, body: { hasApiKey, canImport, models, baseURL, maxOutputTokens, timeoutMs, repairEnabled,
    repairModel, repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } };
}

function invalidSettingsReply(value: unknown): Reply {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { repairModel, repairReasoningEffort, ...rest } = value as Record<string, unknown>;
    const { baseURL } = rest;
    if (baseURL !== undefined && (typeof baseURL !== 'string' || (baseURL.trim() && !normalizeBaseURL(baseURL)))) {
      return failure(400, invalidAddress);
    }
    if (repairModel !== undefined && parseSettingsUpdate(rest) && !parseSettingsUpdate({ ...rest, repairModel })) {
      return failure(400, '修复模型必须从已添加的模型中选择。');
    }
    if (repairReasoningEffort !== undefined && parseSettingsUpdate({ ...rest, repairModel })) {
      return failure(400, '请选择修复模型，并将推理强度设为低、中、高、超高或最高。');
    }
  }
  return failure(400, '请检查模型 ID、密钥和参数范围。');
}

async function testAccess(model: string, apiKey: string, baseURL: string, signal: AbortSignal): Promise<Reply> {
  try {
    const sdk = createProviderClient(apiKey, { baseURL, timeoutMs: 12000 });
    // No completion, prompt or cached test result. This endpoint checks metadata access only.
    const result = await sdk.models.retrieve(model, { signal });
    if (result.object !== 'model' || !result.id) return failure(502, '没有收到有效的模型信息。');
    return { status: 200, body: { ok: true } };
  } catch (error) {
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    if (status === 401) return failure(401, '密钥验证失败，请检查 API 密钥。');
    if (status === 403 || status === 404) return failure(403, '无法读取模型信息，请检查模型 ID 和密钥的读取权限。');
    if (status === 429) return failure(429, '请求受限，请稍后重试。');
    return failure(502, '无法连接模型服务，请检查 API 根地址和网络后重试。');
  }
}

export async function handleSettings(input: unknown, signal: AbortSignal): Promise<Reply> {
  const invalid = failure(400, '请检查模型 ID、密钥和参数范围。');
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid;
  const { action, model, apiKey, value, baseURL } = input as Record<string, unknown>;
  const fields = Object.keys(input);
  const count = fields.length;
  try {
    if (action === 'read' && count === 1) return publicReply(await readSettings());
    if (action === 'import' && count === 1) return publicReply(await importSettings());
    if (action === 'save' && count === 2) {
      const parsed = parseSettingsUpdate(value);
      return parsed ? publicReply(await saveSettings(parsed)) : invalidSettingsReply(value);
    }
    if (action === 'test' && isModelId(model) && fields.every(field => ['action', 'model', 'apiKey', 'baseURL'].includes(field))) {
      if (baseURL !== undefined && typeof baseURL !== 'string') return failure(400, invalidAddress);
      const normalized = baseURL === undefined ? undefined : normalizeBaseURL(baseURL);
      if (baseURL?.trim() && !normalized) return failure(400, invalidAddress);
      const endpoint = normalized ?? defaultBaseURL;
      const key = apiKey === undefined ? await readStoredApiKey(endpoint) : apiKey;
      if (!isApiKey(key)) return failure(400, '请填写有效的 API 密钥。切换 API 根地址后需要重新填写密钥。');
      if (includesApiKey(key, [model], normalized)) return invalid;
      return await testAccess(model, key, endpoint, signal);
    }
    return invalid;
  } catch (error) {
    if (error instanceof EndpointKeyRequiredError) return failure(400, error.message);
    return failure(500, action === 'import' ? '无法导入，请检查旧配置是否完整有效。' : '无法读写本机设置，请检查当前用户的文件权限。');
  }
}
