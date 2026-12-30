import type { ReasoningEffort } from '@iui/protocol';

const labels = {
  low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高',
} satisfies Record<ReasoningEffort, string>;

export function effortLabel(value?: ReasoningEffort): string {
  return value === undefined ? '默认' : labels[value];
}

export function effortHint(value?: ReasoningEffort): string {
  return value === undefined ? '由模型决定推理强度' : `${labels[value]} · ${value}`;
}
