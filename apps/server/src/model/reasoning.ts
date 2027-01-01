import OpenAI from 'openai';

export function isReasoningParameter(param: unknown): boolean {
  return param === 'reasoning' || param === 'reasoning.effort' || param === 'reasoning[effort]';
}

export function rejectedReasoningEffort(error: unknown): boolean {
  // 只信任 SDK 的状态与结构化参数名，不解析含任意上游文本的错误消息。
  return error instanceof OpenAI.BadRequestError && isReasoningParameter(error.param);
}
