import { isDeepStrictEqual } from 'node:util';
import type { CompileDiagnostic, RepairIdentity } from '@iui/compiler';
import { applyRepairRecords, repairPieces, validatePlan, type ProgramPlan, type RepairRecord, type UINode } from '@iui/protocol';

function lineStarts(source: string): number[] {
  return [0, ...Array.from(source.matchAll(/\r\n|[\r\n\u2028\u2029]/gu), match => match.index + match[0].length)];
}

function position(starts: readonly number[], offset: number) {
  let first = 0;
  let last = starts.length;
  while (first + 1 < last) {
    const middle = (first + last) >>> 1;
    if (starts[middle] > offset) last = middle;
    else first = middle;
  }
  return { line: first + 1, column: offset - starts[first] + 1 };
}

function replacementSpans(records: readonly RepairRecord[]) {
  let shift = 0;
  return repairPieces(records).map(piece => {
    const start = piece.start + shift;
    const end = start + piece.replacement.length;
    shift = end - piece.end;
    return { start, end, shift, originalStart: piece.start, insertion: piece.insertion, code: piece.owner.code };
  });
}

/** 以不可变原文为键，复编时按实际生效的所有替换和声明重新计算新位置。 */
export function repairIdentities(records: readonly RepairRecord[], reserved: ReadonlyMap<number, RepairIdentity['reserved']>): RepairIdentity[] {
  const ranges: RepairIdentity[] = [];
  for (const { start, end, originalStart, code, insertion } of replacementSpans(records)) {
    if (insertion || code !== 'model.jsx') continue;
    const allocation = reserved.get(originalStart);
    if (!allocation) throw new Error('缺少原始节点的身份信息');
    ranges.push({ start, end, originalStart, reserved: allocation });
  }
  return ranges;
}

type Range = Pick<RepairRecord, 'start' | 'end'>;

function originalOffsets(range: Range, spans: ReturnType<typeof replacementSpans>): Range | undefined {
  let shift = 0;
  for (const span of spans) {
    if (range.end <= span.start) break;
    // 跨过已删除的原文也会与模型记录重叠。
    if (range.start < span.end) return;
    shift = span.shift;
  }
  return { start: range.start - shift, end: range.end - shift };
}

/** 同一前缀的全部位置共用区间表。根因比对只需偏移，展示位置时才建立行索引。 */
export function originalCoordinates(raw: string, model: readonly RepairRecord[]) {
  const spans = replacementSpans(model);
  let lines: number[] | undefined;
  function offsets(range: Range) {
    const result = originalOffsets(range, spans);
    if (result && result.start >= 0 && result.end <= raw.length && result.start < result.end) return result;
  }
  function locate(range: Range) {
    const result = offsets(range);
    if (result) return { ...result, ...position(lines ??= lineStarts(raw), result.start) };
  }
  function point(at: number) {
    const original = originalOffsets({ start: at, end: at }, spans)?.start;
    return original !== undefined && original >= 0 && original <= raw.length ? original : undefined;
  }
  function sourceKey(at: number) {
    const piece = spans.find(span => span.start <= at && at < span.end);
    return piece ? `${piece.originalStart}:${piece.insertion ? 'insert' : 'edit'}:${at - piece.start}` : point(at);
  }
  return { offsets, locate, point, sourceKey };
}

export function mergeRecords(raw: string, model: readonly RepairRecord[], local: readonly RepairRecord[]): RepairRecord[] {
  if (model.some(record => record.method !== 'model') || local.some(record => record.method !== 'local')) {
    throw new Error('修复记录类型不匹配');
  }
  const candidate = applyRepairRecords(raw, model);
  const expected = applyRepairRecords(candidate, local);
  const spans = replacementSpans(model);
  const lines = lineStarts(raw);
  const rebased = local.map(record => {
    const offsets = originalOffsets(record, spans);
    if (!offsets) throw new Error('本地修复与模型替换范围重叠');
    return { ...record, ...offsets, ...position(lines, offsets.start) };
  });
  const merged = [...model, ...rebased].sort((left, right) => left.start - right.start);
  if (applyRepairRecords(raw, merged) !== expected) throw new Error('合并后的修复记录不能重放候选源码');
  return merged;
}

export function originalDiagnostic(raw: string, model: readonly RepairRecord[], diagnostic: CompileDiagnostic): CompileDiagnostic {
  if (!model.length) return diagnostic;
  const candidate = applyRepairRecords(raw, model);
  const starts = lineStarts(candidate);
  const start = starts[diagnostic.line - 1];
  if (start === undefined) return diagnostic;
  const offset = start + (diagnostic.column ?? 1) - 1;
  let original = offset;
  for (const span of replacementSpans(model)) {
    if (offset < span.start) break;
    if (offset < span.end) {
      original = span.originalStart;
      break;
    }
    original = offset - span.shift;
  }
  const { line, column } = position(lineStarts(raw), original);
  const rebased = { ...diagnostic, line, ...(diagnostic.column === undefined ? {} : { column }) };
  if (diagnostic.reason) Object.defineProperty(rebased, 'reason', { value: diagnostic.reason });
  return rebased;
}

type Target = ProgramPlan['targets'][number];
const generatedOutput = /^\$out\d+_*$/u;

function indexNodes(root: UINode): Map<string, UINode> {
  const nodes = new Map<string, UINode>();
  function visit(node: UINode) {
    nodes.set(node.id, node);
    node.children?.forEach(visit);
  }
  visit(root);
  return nodes;
}

function retainsTree(node: UINode, candidates: ReadonlyMap<string, UINode>, allowMarkdownAppend: boolean): boolean {
  const candidate = candidates.get(node.id);
  if (!candidate || candidate.type !== node.type) return false;
  if (allowMarkdownAppend && node.type === 'Markdown' && candidate.type === 'Markdown') {
    const { content, ...props } = node.props;
    const { content: nextText, ...nextProps } = candidate.props;
    if (!nextText.startsWith(content) || !isDeepStrictEqual(props, nextProps)) return false;
  } else if (!isDeepStrictEqual(candidate.props, node.props)) return false;
  const children = node.children ?? [];
  let next = 0;
  for (const child of candidate.children ?? []) {
    if (child.id === children[next]?.id) next++;
  }
  return next === children.length && children.every(child => retainsTree(child, candidates, allowMarkdownAppend));
}

function targetKey({ nodeId, prop }: Target): string {
  return JSON.stringify([nodeId, prop]);
}

function retainsTargets(before: ProgramPlan, after: ProgramPlan, existing: ReadonlyMap<string, UINode>): boolean {
  const targets = new Map(after.targets.filter(target => existing.has(target.nodeId)).map(target => [targetKey(target), target]));
  if (before.targets.length !== targets.size) return false;
  const mappedOutputs = new Map<string, string>();
  const originalOutputs = new Map<string, string>();
  return before.targets.every(target => {
    const candidate = targets.get(targetKey(target));
    if (!candidate || candidate.state !== target.state) return false;
    const { output } = target;
    const next = candidate.output;
    if (output === undefined || next === undefined) return output === next;
    if (output !== next && (!generatedOutput.test(output) || !generatedOutput.test(next))) return false;
    if ((mappedOutputs.get(output) ?? next) !== next || (originalOutputs.get(next) ?? output) !== output) return false;
    mappedOutputs.set(output, next);
    originalOutputs.set(next, output);
    return true;
  });
}

export function preservesPlan(
  before: ProgramPlan | undefined, after: ProgramPlan, suspendedStates?: Readonly<ProgramPlan['states']>,
  { allowMarkdownAppend = false, addedStates = [] }: { allowMarkdownAppend?: boolean; addedStates?: readonly string[] } = {},
): boolean {
  const validated = validatePlan(after);
  if (!validated.ok) return false;
  const candidate = validated.program;
  // 挂起时最后发布的版本可能早于主流新声明。只接受审计过的完整状态集合，并保留全部旧初值。
  // 仅跳过本次由独立声明区授权并实际出现的新状态，既有初值仍逐一比对。
  let prior = candidate.states;
  if (addedStates.length) {
    prior = { ...candidate.states };
    for (const name of addedStates) {
      if (!Object.hasOwn(prior, name) || (before && Object.hasOwn(before.states, name))) return false;
      delete prior[name];
    }
  }
  if (suspendedStates && !isDeepStrictEqual(prior, suspendedStates)) return false;
  if (!before) return true;
  const sameInitials = suspendedStates
    ? Object.keys(before.states).every(key => Object.hasOwn(candidate.states, key) &&
        isDeepStrictEqual(candidate.states[key], before.states[key]))
    : isDeepStrictEqual(prior, before.states);
  if (candidate.answerId !== before.answerId || candidate.root.id !== before.root.id ||
      !sameInitials || !retainsTree(before.root, indexNodes(candidate.root), allowMarkdownAppend)) return false;
  const existing = indexNodes(before.root);
  const bindings = new Map(candidate.bindings.filter(binding => existing.has(binding.nodeId)).map(binding => [binding.nodeId, binding]));
  if (bindings.size !== before.bindings.length || !retainsTargets(before, candidate, existing)) return false;
  return before.bindings.every(binding => {
    const retained = bindings.get(binding.nodeId);
    // 补回纯声明可能改变编译器生成的事件前导代码与局部编号。事件原文受修复目标边界保护。
    return retained?.eventId === binding.eventId && retained.state === binding.state &&
      Object.is(retained.value, binding.value) && isDeepStrictEqual(retained.action?.writes, binding.action?.writes);
  });
}
