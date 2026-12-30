// 与正式回答一致。未填总时限时保留外部中止，不另外创建倒计时。
export function repairSignal(signal, timeoutMs) {
  return timeoutMs === undefined ? signal : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
}
