import { isModelId, maxRepairTargets } from './settings';
import { isReasoningEffort, type ReasoningEffort } from './reasoning';
import { componentTypes, type ProgramSnapshot, type UINode } from './types';
import { validateProgram } from './validate-program';

export const replayScenarios = ['temperature', 'input', 'repair', 'interrupt'] as const;
export const replayModes = ['unit', 'character', 'random', 'byte'] as const;
export const modelScenarios = ['temperature', 'agent', 'cart', 'prose', 'refusal', 'interrupt', 'invalid'] as const;
export const maxModelSourceBytes = 64 * 1024;
const sourceEncoder = new TextEncoder();
const byteScratch = new Uint8Array(1024);

// 高频短帧只需要长度。复用计数缓冲区，返回前清掉文本。
export function utf8ByteLength(text: string): number {
  if (text.length > byteScratch.length) return sourceEncoder.encode(text).byteLength;
  const { read, written } = sourceEncoder.encodeInto(text, byteScratch);
  byteScratch.fill(0, 0, written);
  return read === text.length ? written : sourceEncoder.encode(text).byteLength;
}

/** 任意切分（包括代理对中间）后的累计字节数须与一次编码完全一致。 */
export class Utf8ByteCounter {
  private highSurrogate = false;
  private bytes = 0;

  append(delta: string): number {
    if (!delta) return this.bytes;
    this.bytes += utf8ByteLength(delta);
    // 单独编码时两个替换字符占 6 字节，拼接后同一码点仅占 4 字节。
    if (this.highSurrogate && /^[\uDC00-\uDFFF]/u.test(delta)) this.bytes -= 2;
    this.highSurrogate = /[\uD800-\uDBFF]$/u.test(delta);
    return this.bytes;
  }
}

export const modelProtocols = ['cfg', 'legacy', 'json'] as const;
export type ModelProtocol = typeof modelProtocols[number];
export type RepairRecord = {
  method: 'local' | 'model';
  code: string;
  /** UTF-16 offsets in the unmodified response, end exclusive. */
  start: number;
  end: number;
  replacement: string;
  line: number;
  column: number;
  /** 由 Server 编码的前置声明。与主替换同一事务，at 使用未修改原文的 UTF-16 偏移。 */
  setup?: { at: number; text: string };
};

export const maxUnitSourceLength = 6000;
export const maxUnitSetupLength = 1200;

export function isRepairUnitNodeId(id: string): boolean {
  return /^ru\d+_\d+$/u.test(id);
}

// 仅服务端消费。只传受限的模型原文和静态选择，不包含运行时状态、操作或语法树。
export type RepairTargetInput = {
  id: string;
  kind: 'expression' | 'label' | 'reference' | 'properties' | 'option' | 'unit';
  /** 普通缺名读取可在可见绑定之外使用单个标量字面量。 */
  allowLiteral?: true;
  scope?: {
    language: 'jsx' | 'js';
    components: string[];
    /** 仅复杂子树需要，取自同一份候选复核信息。 */
    requiredLeaves?: Record<string, number>;
    /** 按原始控件顺序列出不可改写的绑定，不含值和源码。 */
    fixedProps?: Array<{ type: string; props: string[] }>;
    states: Array<{ name: string; setter: string; type: string }>;
    canDeclare: boolean;
    feedback?: string;
  };
  source: string;
  available: string[];
  required: string[];
  problem: string;
  context?: { before?: string; after?: string };
};

export const optionRepairProblem = '单选标识未匹配显示名称。只返回与标识对应的一个原有标签，不能确定则放弃。';

/** 仅接受短标识与静态显示名。编译器、请求预检和发送共用一份边界。 */
export function isOptionRepairInput(input: RepairTargetInput): boolean {
  const { kind, problem, source, available, required, context } = input;
  return kind === 'option' && problem === optionRepairProblem && context === undefined &&
    typeof source === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(source) &&
    Array.isArray(required) && !required.length && Array.isArray(available) &&
    available.length >= 2 && available.length <= 16 &&
    [...available].every(label => typeof label === 'string' && label.length > 0 && label.length <= 64 &&
      label.trim() === label && !/[<>\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(label)) &&
    new Set(available).size === available.length && !available.includes(source);
}

export const maxRepairDecisions = 128;
const repairReasons = [
  'waiting', 'disabled', 'unavailable', 'no-safe-edit', 'budget',
  'declined', 'invalid-edit', 'stale', 'validation', 'unsupported-effort',
] as const;
export type RepairReason = typeof repairReasons[number];
const repairBlockers = ['boundary', 'authority', 'effects', 'context', 'limit'] as const;
export type RepairBlocker = typeof repairBlockers[number];
export type RepairDecision = { reason: RepairReason; line: number; column: number; blocker?: RepairBlocker };

const repairStatuses = ['pending', 'candidate', 'failed', 'timeout', 'rejected'] as const;
export type RepairStatus = typeof repairStatuses[number];
export type ModelRequest = { answerId: string; question: string; protocol: ModelProtocol } & (
  | { mode: 'mock'; scenario: typeof modelScenarios[number] }
  | { mode: 'live'; model?: string; reasoningEffort?: ReasoningEffort }
);

export type ReplayRequest = {
  answerId: string;
  scenario: typeof replayScenarios[number];
  mode: typeof replayModes[number];
};

export type AnswerUsage = { inputTokens: number; outputTokens: number };
export type ModelLookup = {
  components: readonly UINode['type'][];
  elapsedMs: number;
  usage?: AnswerUsage;
};

export type StreamMessage = { schemaVersion: 1; answerId: string } & (
  | { type: 'answer.start' }
  /** 工具调用已开始，未收到可展示的组件名单。该帧不计费也不进入本地回放。 */
  | { type: 'model.lookup.start' }
  | ({ type: 'model.lookup' } & ModelLookup)
  | { type: 'model.delta'; delta: string }
  /** 正文块内的 UTF-16 偏移。临时显示，不创建程序版本或写入用户状态。 */
  | { type: 'markdown.delta'; offset: number; delta: string }
  | ({ type: 'repair.decision' } & RepairDecision)
  | { type: 'repair.records'; version: number; repairs: RepairRecord[] }
  | { type: 'repair.status'; status: RepairStatus; count: number; elapsedMs: number; model?: string; inputTokens?: number; outputTokens?: number }
  | { type: 'program.snapshot'; program: ProgramSnapshot }
  /** 收尾时独立于模型修复的原始分支。可携带该分支自己的本地修正。 */
  | { type: 'repair.baseline'; program: ProgramSnapshot; repairs?: RepairRecord[] }
  | { type: 'diagnostic'; stage: string; line: number; message: string; column?: number; recoverable?: boolean }
  | { type: 'answer.paused' }
  | { type: 'answer.complete'; usage?: AnswerUsage; repairWaitMs?: number }
  | { type: 'answer.error'; message: string; providerMessage?: string; partial?: boolean; usage?: AnswerUsage; repairWaitMs?: number }
);

export function isAnswerId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);
}

// The wire format is JSON. Only consume own data properties, never accessors.
function record(input: unknown): input is Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const prototype = Object.getPrototypeOf(input);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(input).every(key => {
      const d = Object.getOwnPropertyDescriptor(input, key);
      return typeof key === 'string' && !!d?.enumerable && Object.hasOwn(d, 'value');
    });
}

function exact(input: Record<string, unknown>, ...keys: string[]) {
  return Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key));
}

function member<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && list.some(choice => choice === value);
}

export function parseReplayRequest(input: unknown): ReplayRequest | null {
  if (!record(input) || !exact(input, 'answerId', 'scenario', 'mode')) return null;
  const { answerId, scenario, mode } = input;
  if (!isAnswerId(answerId) || !member(replayScenarios, scenario) || !member(replayModes, mode)) return null;
  return { answerId, scenario, mode };
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim();
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readAnswerUsage(raw: unknown): AnswerUsage | undefined {
  if (!record(raw) || !exact(raw, 'inputTokens', 'outputTokens')) return;
  const { inputTokens, outputTokens } = raw;
  if (nonnegativeInteger(inputTokens) && nonnegativeInteger(outputTokens)) return { inputTokens, outputTokens };
}

/** 每个回答独享一个目录。最后一次无新增内容的查询仍有实际用量，下一步只接受正文。 */
export class ComponentLookups {
  readonly #names = new Set<string>();
  #available = true;

  get available(): boolean { return this.#available; }
  get known(): ReadonlySet<string> { return this.#names; }

  add(components: readonly string[]): boolean {
    if (!this.#available) return false;
    const names = parseLookupComponents(components);
    if (!names) return false;
    const before = this.#names.size;
    for (const name of names) this.#names.add(name);
    this.#available = this.#names.size > before && this.#names.size < componentTypes.length;
    return true;
  }
}

/** 工具入参与回放使用相同的组件名单。复制有效值，不执行导入对象上的访问器。 */
export function parseLookupComponents(raw: unknown): UINode['type'][] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > componentTypes.length ||
      Reflect.ownKeys(raw).length !== raw.length + 1) return;
  const names = new Set<UINode['type']>();
  for (let index = 0; index < raw.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, index);
    const value: unknown = descriptor?.value;
    if (!descriptor?.enumerable || !member(componentTypes, value) || names.has(value)) return;
    names.add(value);
  }
  return [...names];
}

function readRepairs(raw: unknown): RepairRecord[] | null {
  if (!Array.isArray(raw) || raw.length > 64 || Reflect.ownKeys(raw).length !== raw.length + 1) return null;
  let cursor = 0;
  let bytes = 0;
  const repairs: RepairRecord[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = Object.getOwnPropertyDescriptor(raw, i)?.value;
    if (!record(item) || !exact(item, 'method', 'code', 'start', 'end', 'replacement', 'line', 'column',
      ...(Object.hasOwn(item, 'setup') ? ['setup'] : []))) return null;
    const { method, code, start, end, replacement, line, column } = item;
    if ((method !== 'local' && method !== 'model') || !text(code, 160) ||
        typeof start !== 'number' || !Number.isSafeInteger(start) || start < cursor ||
        !positiveInteger(end) || end <= start || end > maxModelSourceBytes ||
        !positiveInteger(line) || !positiveInteger(column) ||
        typeof replacement !== 'string' || replacement.length > 16384) return null;
    let setup: RepairRecord['setup'];
    if (Object.hasOwn(item, 'setup')) {
      const value = item.setup;
      if (method !== 'model' || code !== 'model.jsx' || !replacement.trim() ||
          !record(value) || !exact(value, 'at', 'text')) return null;
      const { at, text } = value;
      if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || at > start ||
          typeof text !== 'string' || !text.trim() || text.length > maxUnitSetupLength * 6 + 64 ||
          repairs.some(edit => edit.start < at && at < edit.end)) return null;
      setup = { at, text };
      bytes += utf8ByteLength(setup.text);
    }
    bytes += utf8ByteLength(replacement);
    if (bytes > maxModelSourceBytes) return null;
    repairs.push({ method, code, start, end, replacement, line, column, ...(setup && { setup }) });
    cursor = end;
  }
  return repairs;
}

/** 将同一目标的插入和替换投影为原文顺序，供展示和服务端坐标还原共用。 */
export function repairPieces(records: readonly RepairRecord[]) {
  const result: Array<{ start: number; end: number; replacement: string; owner: RepairRecord; insertion: boolean }> = [];
  for (const owner of records) {
    if (owner.setup) {
      const { at, text } = owner.setup;
      result.push({ start: at, end: at, replacement: text, owner, insertion: true });
    }
    const { start, end, replacement } = owner;
    result.push({ start, end, replacement, owner, insertion: false });
  }
  // 同一块的多个声明按其控件的原文顺序插入，随后才处理同一位置的替换。
  return result.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** For inspection only. Display text must never become executable input on the client. */
export function applyRepairRecords(source: string, repairs: readonly RepairRecord[]): string {
  const records = readRepairs(repairs);
  if (!records || source.length > maxModelSourceBytes) throw new Error('修复记录无效');
  let output = '';
  let cursor = 0;
  let index = 0;
  let line = 1;
  let lineStart = 0;
  const insidePair = (at: number) =>
    /[\uD800-\uDBFF]/.test(source[at - 1]) && /[\uDC00-\uDFFF]/.test(source[at]);
  for (const item of repairPieces(records)) {
    if (item.start < cursor || item.end > source.length) throw new Error('修复区间超出原文');
    while (index < item.start) {
      const char = source[index++];
      if (char === '\r' && source[index] === '\n') index++;
      if (char === '\r' || char === '\n' || char === '\u2028' || char === '\u2029') {
        line++;
        lineStart = index;
      }
    }
    if ((!item.insertion && (line !== item.owner.line || item.start - lineStart + 1 !== item.owner.column)) ||
        (item.insertion && source[item.start - 1] === '\r' && source[item.start] === '\n') ||
        insidePair(item.start) || insidePair(item.end)) throw new Error('修复位置与原文不匹配');
    output += source.slice(cursor, item.start) + item.replacement;
    cursor = item.end;
  }
  output += source.slice(cursor);
  if (utf8ByteLength(output) > maxModelSourceBytes) throw new Error('修复后原文超限');
  return output;
}

export function parseModelRequest(input: unknown): ModelRequest | null {
  if (!record(input)) return null;
  const { answerId, question, mode, scenario, protocol } = input;
  if (!isAnswerId(answerId) || !text(question, 500) || !member(modelProtocols, protocol)) return null;
  const keys = ['answerId', 'question', 'mode', 'protocol'];
  const base = { answerId, question: question.trim(), protocol };
  if (mode === 'live') {
    if (exact(input, ...keys)) return { ...base, mode };
    if (!isModelId(input.model)) return null;
    if (exact(input, ...keys, 'model')) return { ...base, mode, model: input.model };
    if (exact(input, ...keys, 'model', 'reasoningEffort') && isReasoningEffort(input.reasoningEffort)) {
      return { ...base, mode, model: input.model, reasoningEffort: input.reasoningEffort };
    }
  }
  if (mode === 'mock' && member(modelScenarios, scenario) &&
      exact(input, ...keys, 'scenario')) return { ...base, mode, scenario };
  return null;
}

export function parseStreamMessage(input: unknown, answerId: string): StreamMessage | null {
  if (!record(input) || !isAnswerId(answerId) || input.schemaVersion !== 1 || input.answerId !== answerId) return null;
  const base = { schemaVersion: 1, answerId } as const;
  const fields = (...rest: string[]) => exact(input, 'schemaVersion', 'answerId', 'type', ...rest);
  const { type } = input;
  switch (type) {
    case 'answer.start':
    case 'model.lookup.start':
    case 'answer.paused':
      return fields() ? { ...base, type } : null;
    case 'model.lookup': {
      const components = parseLookupComponents(input.components);
      const usage = Object.hasOwn(input, 'usage') ? readAnswerUsage(input.usage) : undefined;
      if (!components || !nonnegativeInteger(input.elapsedMs) ||
          !fields('components', 'elapsedMs', ...(usage ? ['usage'] : []))) return null;
      return { ...base, type, components, elapsedMs: input.elapsedMs, ...(usage && { usage }) };
    }
    case 'model.delta': {
      const { delta } = input;
      return fields('delta') && typeof delta === 'string' && delta.length > 0 &&
        delta.length <= maxModelSourceBytes && utf8ByteLength(delta) <= maxModelSourceBytes
        ? { ...base, type, delta } : null;
    }
    case 'markdown.delta': {
      const { offset, delta } = input;
      // Unicode 模式只匹配未配对的代理码元。上游拆开的码点由解码器拼好再发。
      return fields('offset', 'delta') && nonnegativeInteger(offset) && typeof delta === 'string' &&
        delta.length > 0 && offset + delta.length <= maxModelSourceBytes &&
        !/[\uD800-\uDFFF]/u.test(delta) && offset + utf8ByteLength(delta) <= maxModelSourceBytes
        ? { ...base, type, offset, delta } : null;
    }
    case 'repair.baseline':
    case 'program.snapshot': {
      const hasLocal = type === 'repair.baseline' && Object.hasOwn(input, 'repairs');
      if (!fields('program', ...(hasLocal ? ['repairs'] : []))) return null;
      const result = validateProgram(input.program);
      if (!result.ok || result.program.answerId !== answerId) return null;
      if (!hasLocal) return { ...base, type, program: result.program };
      const repairs = readRepairs(input.repairs);
      return repairs?.length && repairs.every(edit => edit.method === 'local')
        ? { ...base, type, program: result.program, repairs } : null;
    }
    case 'repair.decision': {
      const { reason, line, column, blocker } = input;
      const details = reason === 'no-safe-edit' && member(repairBlockers, blocker) ? { blocker } : {};
      return fields('reason', 'line', 'column', ...Object.keys(details)) && member(repairReasons, reason) &&
        positiveInteger(line) && line <= maxModelSourceBytes && positiveInteger(column) && column <= maxModelSourceBytes
        ? { ...base, type, reason, line, column, ...details } : null;
    }
    case 'repair.records': {
      if (!fields('version', 'repairs') || !positiveInteger(input.version)) return null;
      const repairs = readRepairs(input.repairs);
      return repairs && { ...base, type, repairs, version: input.version };
    }
    case 'repair.status': {
      const { status, count, elapsedMs, inputTokens, outputTokens, model } = input;
      const usage = {
        ...(status === 'pending' && isModelId(model) ? { model } : {}),
        ...(nonnegativeInteger(inputTokens) ? { inputTokens } : {}),
        ...(nonnegativeInteger(outputTokens) ? { outputTokens } : {}),
      };
      return fields('status', 'count', 'elapsedMs', ...Object.keys(usage)) &&
        member(repairStatuses, status) && positiveInteger(count) && count <= maxRepairTargets && nonnegativeInteger(elapsedMs)
        ? { ...base, type, status, count, elapsedMs, ...usage } : null;
    }
    case 'diagnostic': {
      const { stage, line, message, column, recoverable } = input;
      const location = positiveInteger(column) ? { column } : {};
      const recovery = typeof recoverable === 'boolean' ? { recoverable } : {};
      return fields('stage', 'line', 'message', ...Object.keys(location), ...Object.keys(recovery)) &&
        text(stage, 64) && text(message, 1024) && positiveInteger(line)
        ? { ...base, type, stage, line, message, ...location, ...recovery } : null;
    }
    case 'answer.complete':
    case 'answer.error': {
      const report = Object.hasOwn(input, 'usage') ? readAnswerUsage(input.usage) : undefined;
      const usage = {
        ...(report && { usage: report }),
        ...(nonnegativeInteger(input.repairWaitMs) ? { repairWaitMs: input.repairWaitMs } : {}),
      };
      if (type === 'answer.complete') return fields(...Object.keys(usage)) ? { ...base, type, ...usage } : null;
      const { message, partial, providerMessage } = input;
      if (providerMessage !== undefined && !text(providerMessage, 1024)) return null;
      const completion = { ...(typeof partial === 'boolean' && { partial }), ...(providerMessage && { providerMessage }) };
      return fields('message', ...Object.keys(completion), ...Object.keys(usage)) && text(message, 1024)
        ? { ...base, type, message, ...completion, ...usage } : null;
    }
    default:
      return null;
  }
}
