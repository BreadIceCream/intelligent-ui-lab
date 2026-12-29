export function isProgramFrame(message) {
  return message.type === 'program.snapshot' || message.type === 'repair.baseline';
}

export function withAnswerId(message, answerId) {
  return { ...message, answerId, ...(isProgramFrame(message) && { program: { ...message.program, answerId } }) };
}

export function evaluatedTerminal(terminal, unresolvedRepair, tree) {
  if (!terminal || !unresolvedRepair) return terminal;
  return tree !== null && (tree.children === undefined || tree.children.length > 0) ? 'partial' : 'failed';
}

export class ProgramFrameError extends Error {}

// 审阅已经通过 Shared 验证的帧。成效以本机运行结果为准。
export function createProgramApplier(controller, validateBaselineRepairs) {
  let pending;
  let publishedVersion = 0;
  let candidateSeen = false;
  let rejectedModelCount = 0;
  let appliedModelCount = 0;
  let baseline;
  let baselineSeen = false;
  const terminal = message => message.type === 'answer.complete' || message.type === 'answer.error';

  async function attempt(frame, repairs, preserveVisible) {
    const { program } = frame;
    const started = performance.now();
    const result = preserveVisible
      ? await controller.apply(program, undefined, { preserveVisible: true })
      : await controller.apply(program);
    return { frame, repairs, preserveVisible, attempted: true, result, durationMs: performance.now() - started };
  }

  async function apply(message) {
    if (baselineSeen && (!baseline || !terminal(message))) {
      throw new ProgramFrameError('备用程序后应紧邻唯一终态。');
    }
    if (pending && (message.type !== 'program.snapshot' || message.program.version !== pending.version)) {
      throw new ProgramFrameError('修复记录未与匹配版本的程序快照连续送达。');
    }
    switch (message.type) {
      case 'repair.records':
        pending = message;
        break;
      case 'program.snapshot': {
        const repairs = pending?.repairs ?? [];
        pending = undefined;
        publishedVersion = message.program.version;
        const modelCount = repairs.filter(repair => repair.method === 'model').length;
        candidateSeen ||= modelCount > 0;
        const preserveVisible = modelCount > appliedModelCount;
        const outcome = await attempt(message, repairs, preserveVisible);
        if (preserveVisible && outcome.result.status === 'rejected') rejectedModelCount = Math.max(rejectedModelCount, modelCount);
        if (outcome.result.status === 'committed') appliedModelCount = Math.max(appliedModelCount, modelCount);
        return outcome;
      }
      case 'repair.baseline':
        if (!candidateSeen || message.program.version !== publishedVersion + 1) {
          throw new ProgramFrameError('备用程序缺少先前模型候选或版本不连续。');
        }
        if (message.repairs && validateBaselineRepairs) {
          try { validateBaselineRepairs(message.repairs); }
          catch { throw new ProgramFrameError('备用程序的修复位置与原文不匹配。'); }
        }
        baselineSeen = true;
        baseline = message;
        break;
      case 'answer.complete':
      case 'answer.error': {
        if (!baseline) break;
        const frame = baseline;
        baseline = undefined;
        if (appliedModelCount || !rejectedModelCount) {
          return { frame, repairs: [], preserveVisible: false, attempted: false,
            reason: appliedModelCount ? 'model-applied' : 'no-model-rejection', result: { status: 'ignored' } };
        }
        return attempt(frame, frame.repairs ?? [], true);
      }
    }
  }

  return { apply, get unresolvedRepair() { return rejectedModelCount > appliedModelCount; } };
}
