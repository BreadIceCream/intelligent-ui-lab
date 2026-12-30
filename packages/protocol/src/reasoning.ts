// 模型查询不提供可用强度。产品固定提供五档，具体型号是否接受由上游判断。
export const reasoningEfforts = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'] as const);
export type ReasoningEffort = typeof reasoningEfforts[number];
export const defaultReasoningEffort = 'high' satisfies ReasoningEffort;

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return reasoningEfforts.some(effort => effort === value);
}
