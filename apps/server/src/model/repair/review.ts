import { makeModelRecord, reviewUnitRepair, type RepairIdentity, type RepairTarget, type SourceCompiler } from '@iui/compiler';
import type { ModelProtocol, RepairRecord } from '@iui/protocol';
import { isDeepStrictEqual } from 'node:util';
import { originalCoordinates } from './overlay';

export type Replacement = { id: string; replacement: string | null; setup?: string | null };
export type ReviewedEdits = {
  edits: RepairRecord[];
  unit?: { reserved: RepairIdentity['reserved']; states: string[] };
};
export type ReviewFailure = 'declined' | 'invalid-edit' | 'stale' | 'validation';

export function groupTargets(targets: readonly RepairTarget[]) {
  const grouped = new Map<number | string, RepairTarget[]>();
  for (const target of targets) {
    const key = target.group ?? target.input.id;
    const group = grouped.get(key);
    if (group) group.push(target);
    else grouped.set(key, [target]);
  }
  return [...grouped.values()];
}

function setupBlock(protocol: ModelProtocol, source: string): string {
  switch (protocol) {
    case 'legacy': return '```js live\n' + source + '\n```\n';
    case 'json': return JSON.stringify({ js: source }) + ',';
    case 'cfg': return '@@js\n' + source + '\n@@end\n';
  }
}

// 诊断反馈不能改变最初给出的编辑范围和依赖。
function matches(target: RepairTarget, previous: RepairTarget) {
  if (target.group !== previous.group || target.kind !== previous.kind) return false;
  if (!previous.input.scope?.feedback) return isDeepStrictEqual(target.input, previous.input);
  const { feedback: _feedback, ...scope } = previous.input.scope;
  return isDeepStrictEqual(target.input, { ...previous.input, scope });
}

// 模型只提供代码。区间、插入点、协议外壳和旧节点编号由当前编译结果确定。
export function reviewGroup(
  sent: readonly RepairTarget[], current: readonly RepairTarget[], repairs: readonly Replacement[],
  protocol: ModelProtocol, coordinates: ReturnType<typeof originalCoordinates>,
): ReviewedEdits | ReviewFailure | { feedback: string } {
  const edits: RepairRecord[] = [];
  const used = new Set<string>();
  for (const previous of sent) {
    const target = current.find(t => matches(t, previous));
    if (!target) return 'stale';
    const answers = repairs.filter(item => item.id === target.input.id);
    if (answers.length !== 1) return 'invalid-edit';
    const { replacement, setup } = answers[0];
    if (replacement === null) return setup == null ? 'declined' : 'invalid-edit';
    try {
      if (target.kind === 'unit') {
        if (repairs.length !== 1 || sent.length !== 1) return 'invalid-edit';
        const result = reviewUnitRepair(target, replacement, setup, protocol);
        if (!('repair' in result)) return result.feedback ? { feedback: result.feedback } : 'invalid-edit';
        const { record, states } = result.repair;
        const range = coordinates.locate(record);
        if (!range) return 'stale';
        if (record.setup) {
          const at = coordinates.point(record.setup.at);
          if (at === undefined || at > range.start) return 'stale';
          record.setup = { at, text: setupBlock(protocol, record.setup.text) };
        }
        return { edits: [{ ...record, ...range }], unit: { reserved: target.reserved, states } };
      }
      if (setup !== undefined) return 'invalid-edit';
      const edit = makeModelRecord(target, replacement, protocol, used);
      if (!edit) return 'invalid-edit';
      const range = coordinates.locate(edit);
      if (!range) return 'stale';
      edits.push({ ...edit, ...range });
    } catch {
      return 'invalid-edit';
    }
  }
  return { edits };
}

// 复编后的根因逐一映回同一份原文。原先隔离的外部写入也必须保持隔离，
// 包括请求在途期间新增的下游声明。只对本次实际恢复的范围作决定。
export function preservesIsolation(
  before: SourceCompiler, after: SourceCompiler, raw: string,
  previous: readonly RepairRecord[], next: readonly RepairRecord[],
): boolean {
  const existing = new Set<string>();
  const isolatedWrites = new Set<string>();
  function check(compiler: SourceCompiler, records: readonly RepairRecord[], collect: boolean) {
    const { offsets } = originalCoordinates(raw, records);
    // 只比较不可变原文中的独立站点。移走错误或在修改区产生新错误都不是有效进展。
    function account(key: string) {
      if (collect) existing.add(key);
      else if (!existing.delete(key)) return false;
      return true;
    }
    for (const at of compiler.viewFaultOffsets) {
      const span = offsets({ start: at, end: at + 1 });
      if (!span) return false;
      // 脚本冲突挂起的前缀此前没有进行视图检查，不能把首次检查当作既有故障已恢复。
      if (!account('jsx:' + span.start) && !before.suspendedStates) return false;
    }
    for (const issue of compiler.issues) {
      if (issue.writesExistingData) {
        const range = offsets(issue);
        if (!range) return false;
        // 同一声明可含多个声明符。只剩部分提供者也可能已经激活了其中一次写入。
        const id = JSON.stringify([range.start, range.end, ...issue.provides]);
        if (collect) isolatedWrites.add(id);
        else isolatedWrites.delete(id);
      }
      if (issue.kind === 'blocked') continue;
      for (const site of issue.sites ?? [issue]) {
        const span = offsets(site);
        if (!span) return false;
        const key = `${issue.kind}:${span.start}:${span.end}`;
        if (!account(key)) return false;
      }
    }
    return true;
  }
  return check(before, previous, true) && check(after, next, false) && existing.size > 0 && isolatedWrites.size === 0;
}
