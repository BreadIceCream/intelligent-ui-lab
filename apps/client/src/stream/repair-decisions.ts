import { maxRepairDecisions, type RepairDecision, type RepairReason } from '@iui/protocol';
import { hasSourceCharacter } from './source-location';

export const repairDecisionKinds: Record<RepairReason, 'skipped' | 'declined' | 'rejected'> = {
  waiting: 'skipped',
  disabled: 'skipped',
  unavailable: 'skipped',
  'no-safe-edit': 'skipped',
  budget: 'skipped',
  declined: 'declined',
  'invalid-edit': 'rejected',
  'unsupported-effort': 'rejected',
  stale: 'rejected',
  validation: 'rejected',
};

export class RepairDecisions {
  private count = 0;

  check(decision: RepairDecision, source: string, live: boolean, pending: boolean): string | undefined {
    if (!live) return '当前来源不接受修复决策。';
    if (pending !== (repairDecisionKinds[decision.reason] !== 'skipped')) return '修复决策与修复批次顺序不匹配。';
    if (this.count >= maxRepairDecisions) return '修复决策超过数量限制。';
    if (!hasSourceCharacter(source, decision)) return '修复决策位置与模型原文不匹配。';
    this.count++;
  }
}
