import { maxProgramBytes, maxTemplateDepth, maxTemplateNodes, type ProgramSnapshot, type StateValue } from '@iui/protocol';

export type Values = Record<string, StateValue>;
export type OutputValues = Record<string, StateValue>;
export type CollectionOutputKinds = Readonly<Record<string, ProgramSnapshot['collections'][string] | 'data' | 'ui'>>;

export const outputBudget = 64 * 1024;
// 结构化界面另计预算。授权仅限渲染结果，状态、事件和普通输出不获得额外空间。
export const uiBudget = maxProgramBytes;
export const uiDepth = 2 * maxTemplateDepth + 4;
export const uiEntries = 16 * maxTemplateNodes;
export function packedBudget(collections?: CollectionOutputKinds) {
  return outputBudget + (collections?.$ui === 'ui' ? uiBudget : 0);
}

// 仅传递可信的错误类别，避免把脚本中的值、错误对象或堆栈带出虚拟机。
const messages = {
  execution: '程序执行失败',
  timeout: '计算超时，已终止本次执行',
  memory: '计算超出内存限制',
  stack: '计算超出调用栈限制',
  output: '计算结果不符合声明',
  limit: '计算结果超出大小限制',
  startup: '执行引擎加载失败，请重试',
  worker: '计算线程响应异常，请重试',
  disposed: '当前回答已关闭',
} as const;

export type EngineErrorCode = keyof typeof messages;

export function isEngineErrorCode(value: unknown): value is EngineErrorCode {
  return typeof value === 'string' && Object.hasOwn(messages, value);
}

export class EngineError extends Error {
  constructor(readonly code: EngineErrorCode) {
    super(messages[code]);
    this.name = 'EngineError';
  }
}

/** 引擎只处理数据。回答版本、状态提交和 UI 树均由宿主控制。 */
export interface ExecutionEngine {
  /** 隔离引擎已生成 JSON 时可直接传递，由接收端按同一契约复核。 */
  evaluatePacked?(
    source: string, state: Readonly<Values>, outputs: readonly string[], collections?: CollectionOutputKinds,
  ): Promise<string>;
  evaluate(
    source: string, state: Readonly<Values>, outputs: readonly string[], collections?: CollectionOutputKinds,
  ): Promise<OutputValues>;
  dispose(): void;
}
