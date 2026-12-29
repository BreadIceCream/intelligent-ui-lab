import type { RepairRecord, StreamMessage, UINode } from '@iui/protocol';
import type { RuntimeResult } from '@iui/runtime';

export function isProgramPublication(message: StreamMessage): message is Extract<StreamMessage, { type: 'program.snapshot' | 'repair.baseline' }> {
  return message.type === 'program.snapshot' || message.type === 'repair.baseline';
}

export function isAnswerTerminal(message: StreamMessage): message is Extract<StreamMessage, { type: 'answer.complete' | 'answer.error' }> {
  return message.type === 'answer.complete' || message.type === 'answer.error';
}

export function hasVisibleAnswer(tree: UINode | null): boolean {
  return tree !== null && (tree.children === undefined || tree.children.length > 0);
}

export function sameRepairRecord(a: RepairRecord, b: RepairRecord): boolean {
  return a.method === b.method && a.start === b.start && a.end === b.end && a.replacement === b.replacement &&
    a.code === b.code && a.line === b.line && a.column === b.column &&
    a.setup?.at === b.setup?.at && a.setup?.text === b.setup?.text;
}

export class RepairPublications {
  private lastVersion = 0;
  private offered = 0;
  private applied = 0;
  private rejected = 0;

  shouldProtect(modelRecords: number): boolean {
    return modelRecords > this.applied;
  }

  observe(version: number, modelRecords: number, status: RuntimeResult['status']): void {
    this.lastVersion = version;
    this.offered = Math.max(this.offered, modelRecords);
    if (status === 'rejected' && this.shouldProtect(modelRecords)) this.rejected = Math.max(this.rejected, modelRecords);
    if (status === 'committed') this.applied = modelRecords;
  }

  validBaseline(version: number, committedVersion: number): boolean {
    return this.offered > 0 && version > committedVersion && version === this.lastVersion + 1;
  }

  get unresolved(): boolean {
    return this.rejected > this.applied;
  }

  get canUseBaseline(): boolean {
    return this.applied === 0 && this.unresolved;
  }
}
