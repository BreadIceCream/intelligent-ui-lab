import type { ProgramSnapshot, UINode } from '@iui/protocol';
import { expect } from 'vitest';
import { RuntimeController } from '../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../packages/runtime/src/quickjs';

export function renderTestProgram(program: ProgramSnapshot): Promise<UINode>;
export function renderTestProgram(program: ProgramSnapshot | undefined): Promise<UINode | undefined>;
export async function renderTestProgram(program: ProgramSnapshot | undefined): Promise<UINode | undefined> {
  if (!program) return;
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    return runtime.getSnapshot().tree!;
  } finally {
    runtime.dispose();
  }
}
