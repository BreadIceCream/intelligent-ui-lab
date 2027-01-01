import { defaultReasoningEffort, isReasoningEffort, type ReasoningEffort } from './reasoning';

// 每批编辑目标上限，与用户可独立配置的总请求次数无关。
export const maxRepairTargets = 3;
export const defaultBaseURL = 'https://api.openai.com/v1';
const maxBaseURLLength = 2048;
const maxModels = 64;
const maxModelIdLength = 128;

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

export type PublicSettings = ModelSettings & { hasApiKey: boolean; canImport: boolean; keyRevision?: string };
// Acknowledgements belong to individual operations, never to the saved settings.
export type KeyReuse = { from: string; to: string; revision: string };
// Omitted keeps the current key subject to the endpoint check. null explicitly removes it.
export type SettingsUpdate = ModelSettings & { apiKey?: string | null };
export type SettingsTest = { action: 'test'; model: string; baseURL?: string; apiKey?: string };
export type SettingsIssue = { field: string; message: string; index?: number };
type SettingsValidation<T> = { ok: true; value: T } | { ok: false; issue: SettingsIssue };

export const invalidSettingsRequest: SettingsIssue = Object.freeze({
  field: 'request', message: '无法识别设置请求的格式或字段。请刷新页面并确认页面与本机服务版本一致。',
});

function invalid(field: string, message: string, index?: number): { ok: false; issue: SettingsIssue } {
  return { ok: false, issue: { field, message, ...(index !== undefined && { index }) } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function defaultModelSettings(): ModelSettings {
  return { models: [], repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: maxRepairTargets };
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maxModelIdLength && !/^sk-/i.test(value) &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/u.test(value);
}

export function normalizeBaseURL(value: string): string | undefined {
  const result = validateBaseURL(value);
  return result.ok ? result.value : undefined;
}

function validateBaseURL(value: unknown): SettingsValidation<string | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== 'string') return invalid('baseURL', 'API 根地址必须是文本，或留空使用官方地址。');
  const address = value.trim();
  if (!address) return { ok: true, value: undefined };
  const tooLong = () => invalid('baseURL', `API 根地址最多 ${maxBaseURLLength} 个字符（规范化后也须符合此上限）。`);
  if (address.length > maxBaseURLLength) return tooLong();
  const malformed = () => invalid('baseURL', '请填写包含有效主机名的 HTTPS 或本机回环 HTTP 根地址。');
  const authority = /^https?:\/\/([^/]+)/iu.exec(address)?.[1];
  if (authority?.includes('@')) return invalid('baseURL', 'API 根地址不能包含账号或密码，请使用单独的 API 密钥字段。');
  if (/[?#]/u.test(address)) return invalid('baseURL', 'API 根地址不能包含查询参数或片段，请删除问号或井号及其后面的内容。');
  if (!authority || /[\u0000-\u0020\u007f\\]/u.test(address)) return malformed();
  try {
    const url = new URL(address);
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/u.test(url.hostname);
    if (url.protocol === 'http:' && !loopback) return invalid('baseURL', '只有本机回环地址可用 HTTP，其他 API 根地址请使用 HTTPS。');
    const normalized = url.origin + url.pathname.replace(/\/+$/u, '');
    return normalized.length <= maxBaseURLLength ? { ok: true, value: normalized } : tooLong();
  } catch {
    return malformed();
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
  timeoutMs: { label: '请求超时（毫秒）', max: 2147483647 },
  maxOutputTokens: { label: '最大输出 Token', max: Number.MAX_SAFE_INTEGER },
  repairMaxRequests: { label: '最多修复请求', max: Number.MAX_SAFE_INTEGER },
  repairMaxTargets: { label: '每批修复目标', max: maxRepairTargets },
  repairTimeoutMs: { label: '修复超时（毫秒）', max: 2147483647 },
  repairMaxOutputTokens: { label: '修复最大输出 Token', max: Number.MAX_SAFE_INTEGER },
};
const fields = new Set(['models', 'baseURL', 'apiKey', 'repairEnabled', 'repairModel', 'repairReasoningEffort', ...Object.keys(limits)]);
const testFields = new Set(['action', 'model', 'baseURL', 'apiKey']);

function invalidModelId(value: unknown, field: string, index?: number) {
  if (typeof value !== 'string' || !value.trim()) return invalid(field, '请填写模型 ID。', index);
  if (value.length > maxModelIdLength) return invalid(field, `模型 ID 最多 ${maxModelIdLength} 个字符。`, index);
  if (/^sk-/iu.test(value)) return invalid(field, '模型 ID 不能填写 API 密钥。', index);
  return invalid(field, '模型 ID 每段须以英文字母或数字开头，可包含点、下划线、冒号或连字符，命名空间用斜杠分隔。', index);
}

function invalidApiKey() {
  return invalid('apiKey', 'API 密钥必须包含 1 到 2048 个可见 ASCII 字符，且不能含空格、换行或其他不可见字符。');
}

function keyPlacementIssue(key: string, models: string[], baseURL: string | undefined, field: 'models' | 'model') {
  if (includesApiKey(key, [], baseURL)) return invalid('baseURL', 'API 根地址不能包含 API 密钥，请在单独的密钥字段填写。');
  const index = models.findIndex(model => model.includes(key));
  if (index !== -1) return invalid(field, '模型 ID 不能包含 API 密钥，请在单独的密钥字段填写。', field === 'models' ? index : undefined);
}

export function validateSettingsUpdate(value: unknown): SettingsValidation<SettingsUpdate> {
  if (!isObject(value) || Object.keys(value).some(key => !fields.has(key))) return { ok: false, issue: invalidSettingsRequest };
  const { baseURL: address, ...data } = value;
  const normalized = validateBaseURL(address);
  if (!normalized.ok) return normalized;
  const baseURL = normalized.value;
  const { models, apiKey, repairEnabled, repairModel, repairReasoningEffort } = data;
  if (!Array.isArray(models)) return invalid('models', '模型 ID 必须以列表提供。');
  if (models.length > maxModels) return invalid('models', `最多可添加 ${maxModels} 个模型。`);
  const seenModels = new Set<string>();
  for (const [index, model] of models.entries()) {
    if (!isModelId(model)) return invalidModelId(model, 'models', index);
    if (seenModels.has(model)) return invalid('models', '模型 ID 已在列表中，请删除或修改这一行。', index);
    seenModels.add(model);
  }
  if (apiKey != null) {
    if (!isApiKey(apiKey)) return invalidApiKey();
    const misplaced = keyPlacementIssue(apiKey, models, baseURL, 'models');
    if (misplaced) return misplaced;
  }
  if (typeof repairEnabled !== 'boolean') return invalid('repairEnabled', '请选择是否启用局部修复。');
  if (repairModel !== undefined && (!isModelId(repairModel) || !seenModels.has(repairModel))) {
    return invalid('repairModel', '修复模型必须从已添加的模型中选择。');
  }
  if (repairReasoningEffort !== undefined && (!repairModel || !isReasoningEffort(repairReasoningEffort))) {
    return invalid('repairReasoningEffort', '请选择修复模型，并将推理强度设为低、中、高、超高或最高。');
  }
  for (const [key, { label, max }] of Object.entries(limits)) {
    const item = data[key];
    if (item !== undefined && (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 1 || item > max)) {
      const tooLarge = typeof item === 'number' && item > max;
      if (tooLarge && max === Number.MAX_SAFE_INTEGER) return invalid(key, `「${label}」数值过大，请减小后重试或留空。`);
      return invalid(key, tooLarge || key === 'repairMaxTargets'
        ? `「${label}」请填写 1 至 ${max} 的整数，或留空。`
        : `「${label}」请填写正整数，或留空。`);
    }
  }
  return { ok: true, value: {
    ...data, models: [...models], repairEnabled,
    ...(baseURL !== undefined && { baseURL }),
    ...(repairModel !== undefined && { repairReasoningEffort: repairReasoningEffort ?? defaultReasoningEffort }),
  } };
}

export function parseSettingsUpdate(value: unknown): SettingsUpdate | null {
  const result = validateSettingsUpdate(value);
  return result.ok ? result.value : null;
}

export function validateSettingsTest(value: unknown): SettingsValidation<SettingsTest> {
  if (!isObject(value) || value.action !== 'test' || Object.keys(value).some(key => !testFields.has(key))) {
    return { ok: false, issue: invalidSettingsRequest };
  }
  const { model, baseURL: address, apiKey } = value;
  if (!isModelId(model)) return invalidModelId(model, 'model');
  const normalized = validateBaseURL(address);
  if (!normalized.ok) return normalized;
  const baseURL = normalized.value;
  if (apiKey !== undefined) {
    if (!isApiKey(apiKey)) return invalidApiKey();
    const misplaced = keyPlacementIssue(apiKey, [model], baseURL, 'model');
    if (misplaced) return misplaced;
  }
  return { ok: true, value: { action: 'test', model, ...(baseURL !== undefined && { baseURL }), ...(apiKey !== undefined && { apiKey }) } };
}
