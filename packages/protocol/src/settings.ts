import { defaultReasoningEffort, isReasoningEffort, type ReasoningEffort } from './reasoning';

// 每批编辑目标上限，与用户可独立配置的总请求次数无关。
export const maxRepairTargets = 3;

export type ModelSettings = {
  models: string[];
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
// Omitted keeps the current key. null explicitly removes it.
export type SettingsUpdate = ModelSettings & { apiKey?: string | null };

export function defaultModelSettings(): ModelSettings {
  return { models: [], repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: maxRepairTargets };
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && !/^sk-/i.test(value) && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

export function isApiKey(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,2048}$/.test(value);
}

const limits = {
  timeoutMs: 2147483647, maxOutputTokens: Number.MAX_SAFE_INTEGER,
  repairMaxRequests: Number.MAX_SAFE_INTEGER, repairMaxTargets: maxRepairTargets,
  repairTimeoutMs: 2147483647, repairMaxOutputTokens: Number.MAX_SAFE_INTEGER,
};
const fields = new Set(['models', 'apiKey', 'repairEnabled', 'repairModel', 'repairReasoningEffort', ...Object.keys(limits)]);

export function parseSettingsUpdate(value: unknown): SettingsUpdate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !fields.has(key))) return null;
  const data = value as Record<string, unknown>;
  const { models, apiKey, repairEnabled, repairModel, repairReasoningEffort } = data;
  if (!Array.isArray(models) || models.length > 64 || !models.every(isModelId) ||
      new Set(models).size !== models.length || typeof repairEnabled !== 'boolean' ||
      (repairModel !== undefined && (!isModelId(repairModel) || !models.includes(repairModel))) ||
      (repairReasoningEffort !== undefined && (!repairModel || !isReasoningEffort(repairReasoningEffort))) ||
      (apiKey != null && (!isApiKey(apiKey) || models.includes(apiKey) || apiKey === repairModel))) return null;
  for (const [key, max] of Object.entries(limits)) {
    const item = data[key];
    if (item !== undefined && (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 1 || item > max)) return null;
  }
  return {
    ...data, models: [...models], repairEnabled,
    ...(repairModel !== undefined && { repairReasoningEffort: repairReasoningEffort ?? defaultReasoningEffort }),
  };
}
