import { defaultReasoningEffort, isReasoningEffort, type ReasoningEffort } from './reasoning';

// 每批编辑目标上限，与用户可独立配置的总请求次数无关。
export const maxRepairTargets = 3;
export const defaultBaseURL = 'https://api.openai.com/v1';
const maxBaseURLLength = 2048;

export type ModelSettings = {
  models: string[];
  baseURL?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  repairEnabled: boolean;
  repairModel?: string;
  repairReasoningEffort?: ReasoningEffort;
  repairMaxRequests?: number;
  repairMaxTargets?: number;
  repairTimeoutMs?: number;
  repairMaxOutputTokens?: number;
};

export type PublicSettings = ModelSettings & { hasApiKey: boolean; canImport: boolean };
// Omitted keeps the current key for the same endpoint. null explicitly removes it.
export type SettingsUpdate = ModelSettings & { apiKey?: string | null };

export function defaultModelSettings(): ModelSettings {
  return { models: [], repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: maxRepairTargets };
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && !/^sk-/i.test(value) &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/u.test(value);
}

export function normalizeBaseURL(value: string): string | undefined {
  const address = value.trim();
  if (address.length > maxBaseURLLength) return;
  const authority = /^https?:\/\/([^/]+)/iu.exec(address)?.[1];
  if (!authority || authority.includes('@') || /[\u0000-\u0020\u007f\\?#]/u.test(address)) return;
  try {
    const url = new URL(address);
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/u.test(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return;
    const normalized = url.origin + url.pathname.replace(/\/+$/u, '');
    return normalized.length <= maxBaseURLLength ? normalized : undefined;
  } catch {
    return undefined;
  }
}

export function isApiKey(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,2048}$/.test(value);
}

export function includesApiKey(apiKey: string, models: readonly string[], baseURL?: string): boolean {
  if (models.some(model => model.includes(apiKey)) || baseURL?.includes(apiKey)) return true;
  // 密钥仅允许 ASCII。识别 URL 中的百分号编码，即使路径还有其他字节。
  return baseURL?.replace(/%([0-9a-f]{2})/giu, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .includes(apiKey) ?? false;
}

const limits = {
  timeoutMs: 2147483647, maxOutputTokens: Number.MAX_SAFE_INTEGER,
  repairMaxRequests: Number.MAX_SAFE_INTEGER, repairMaxTargets: maxRepairTargets,
  repairTimeoutMs: 2147483647, repairMaxOutputTokens: Number.MAX_SAFE_INTEGER,
};
const fields = new Set(['models', 'baseURL', 'apiKey', 'repairEnabled', 'repairModel', 'repairReasoningEffort', ...Object.keys(limits)]);

export function parseSettingsUpdate(value: unknown): SettingsUpdate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !fields.has(key))) return null;
  const { baseURL: address, ...data } = value as Record<string, unknown>;
  if (address !== undefined && typeof address !== 'string') return null;
  const baseURL = address === undefined ? undefined : normalizeBaseURL(address);
  if (address?.trim() && !baseURL) return null;
  const { models, apiKey, repairEnabled, repairModel, repairReasoningEffort } = data;
  if (!Array.isArray(models) || models.length > 64 || !models.every(isModelId) ||
      new Set(models).size !== models.length || typeof repairEnabled !== 'boolean' ||
      (repairModel !== undefined && (!isModelId(repairModel) || !models.includes(repairModel))) ||
      (repairReasoningEffort !== undefined && (!repairModel || !isReasoningEffort(repairReasoningEffort))) ||
      (apiKey != null && (!isApiKey(apiKey) || includesApiKey(apiKey, models, baseURL)))) return null;
  for (const [key, max] of Object.entries(limits)) {
    const item = data[key];
    if (item !== undefined && (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 1 || item > max)) return null;
  }
  return {
    ...data, models: [...models], repairEnabled,
    ...(baseURL !== undefined && { baseURL }),
    ...(repairModel !== undefined && { repairReasoningEffort: repairReasoningEffort ?? defaultReasoningEffort }),
  };
}
