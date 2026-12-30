import { isApiKey, isModelId, parseSettingsUpdate, type PublicSettings } from '@iui/protocol';
import OpenAI from 'openai';
import { importSettings, readSettings, readStoredApiKey, saveSettings } from './config';

type Reply = { status: number; body: PublicSettings | { ok: true } | { error: string } };
const failure = (status: number, error: string): Reply => ({ status, body: { error } });

// Only return the public projection, even if the persistence adapter later adds private fields.
function publicReply(settings: PublicSettings): Reply {
  const { hasApiKey, canImport, models, maxOutputTokens, timeoutMs, repairEnabled, repairModel,
    repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } = settings;
  return { status: 200, body: { hasApiKey, canImport, models, maxOutputTokens, timeoutMs, repairEnabled,
    repairModel, repairReasoningEffort, repairMaxRequests, repairMaxTargets, repairTimeoutMs, repairMaxOutputTokens } };
}

function invalidSettingsReply(value: unknown): Reply {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { repairModel, repairReasoningEffort, ...rest } = value as Record<string, unknown>;
    if (repairModel !== undefined && parseSettingsUpdate(rest) && !parseSettingsUpdate({ ...rest, repairModel })) {
      return failure(400, '修复模型必须从已添加的模型中选择。');
    }
    if (repairReasoningEffort !== undefined && parseSettingsUpdate({ ...rest, repairModel })) {
      return failure(400, '请选择修复模型，并将推理强度设为低、中、高、超高或最高。');
    }
  }
  return failure(400, '请检查模型 ID、密钥和参数范围。');
}

async function testAccess(model: string, apiKey: string, signal: AbortSignal): Promise<Reply> {
  try {
    const sdk = new OpenAI({
      apiKey, adminAPIKey: null, organization: null, project: null, webhookSecret: null,
      baseURL: 'https://api.openai.com/v1', defaultHeaders: { Authorization: `Bearer ${apiKey}` },
      logLevel: 'off', maxRetries: 0, timeout: 12000, fetchOptions: { redirect: 'error' },
    });
    // No completion, prompt or cached test result. This endpoint checks metadata access only.
    const result = await sdk.models.retrieve(model, { signal });
    if (result.object !== 'model' || !result.id) return failure(502, '没有收到有效的模型信息。');
    return { status: 200, body: { ok: true } };
  } catch (error) {
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    if (status === 401) return failure(401, '密钥验证失败，请检查 API 密钥。');
    if (status === 403 || status === 404) return failure(403, '无法读取模型信息，请检查模型 ID 和密钥的读取权限。');
    if (status === 429) return failure(429, '请求受限，请稍后重试。');
    return failure(502, '无法连接 OpenAI，请检查网络后重试。');
  }
}

export async function handleSettings(input: unknown, signal: AbortSignal): Promise<Reply> {
  const invalid = failure(400, '请检查模型 ID、密钥和参数范围。');
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid;
  const { action, model, apiKey, value } = input as Record<string, unknown>;
  const count = Object.keys(input).length;
  try {
    if (action === 'read' && count === 1) return publicReply(await readSettings());
    if (action === 'import' && count === 1) return publicReply(await importSettings());
    if (action === 'save' && count === 2) {
      const parsed = parseSettingsUpdate(value);
      return parsed ? publicReply(await saveSettings(parsed)) : invalidSettingsReply(value);
    }
    if (action === 'test' && isModelId(model) && count === (apiKey === undefined ? 2 : 3)) {
      const key = apiKey === undefined ? await readStoredApiKey() : apiKey;
      if (!isApiKey(key)) return failure(400, '请先填写有效的 API 密钥。');
      return await testAccess(model, key, signal);
    }
    return invalid;
  } catch {
    return failure(500, action === 'import' ? '无法导入，请检查旧配置是否完整有效。' : '无法读写本机设置，请检查当前用户的文件权限。');
  }
}
