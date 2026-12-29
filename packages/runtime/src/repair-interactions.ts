import { componentMetadata, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { activeNodes, differentControlEvents, findActiveNode, readControlEvent, resolveControlEvent } from './control-events';
import { bindingViewId } from './dynamic-views';
import type { ExecutionEngine, Values } from './engine';
import { evaluateActionWrite, prepareStateWrite, stateBudgetError, type WriteDiagnostic } from './event-writes';
import { materialize, type MaterializedTree } from './materialize';
import type { VisibleProgram } from './preserve-visible';
import { sameData } from './reuse-tree';

type ProbeFailure = { phase: 'event' | 'state' | 'evaluation' | 'output' | 'tree'; diagnostic: WriteDiagnostic };
const maxProbedControls = 8;
const maxProbeEvaluations = 32;
const maxProbeDurationMs = 1_000;

export function repairProbeBudget() {
  let remaining = maxProbeEvaluations;
  let deadline: number | undefined;
  const hasTime = () => deadline === undefined || performance.now() < deadline;
  return {
    hasTime,
    takeEvaluation() {
      deadline ??= performance.now() + maxProbeDurationMs;
      return remaining-- > 0 && hasTime();
    },
  };
}

function publishedControlEvents(before: VisibleProgram | null): Map<string, string> {
  const published = new Map<string, string>();
  if (!before) return published;
  const bindings = new Map(before.program.bindings.map(binding => [binding.nodeId, binding.eventId]));
  for (const node of activeNodes(before.tree)) {
    if ('onChange' in node.props) {
      const eventId = before.dynamicBindings.get(node.id)?.eventId ?? bindings.get(node.id);
      if (eventId === node.props.onChange) published.set(node.id, eventId);
    }
  }
  return published;
}

function* newRepairControls(program: ProgramSnapshot, before: VisibleProgram | null, trial: MaterializedTree) {
  const published = publishedControlEvents(before);
  const bindings = new Map(program.bindings.map(binding => [binding.nodeId, binding.eventId]));
  for (const node of activeNodes(trial.tree)) {
    if (!('onChange' in node.props) || published.get(node.id) === node.props.onChange) continue;
    const dynamic = trial.bindings.get(node.id);
    if ((dynamic?.eventId ?? bindings.get(node.id)) !== node.props.onChange) continue;
    yield { node, dynamic };
  }
}

function sameReadout(before: UINode, after: UINode, prop: 'checked' | 'value'): boolean {
  const current = (before.props as Record<string, unknown>)[prop];
  const next = (after.props as Record<string, unknown>)[prop];
  // 数值控件把 -0 和 0 显示成同一个读数。
  return Array.isArray(current) && Array.isArray(next)
    ? current.length === next.length && current.every((item, index) => item === next[index]) : current === next;
}

export async function probeRepairInteractions(engine: ExecutionEngine, program: ProgramSnapshot, state: Readonly<Values>,
  trial: MaterializedTree, before: VisibleProgram | null, recoverAppearance: boolean, isActive: () => boolean,
  budget: ReturnType<typeof repairProbeBudget>,
): Promise<ProbeFailure | undefined> {
  const controls = newRepairControls(program, before, trial);
  let probes = 0;
  let eventSerial = 0;
  for (const { node, dynamic } of controls) {
    const id = node.id;
    const control = componentMetadata[node.type].control;
    if (control?.event !== 'onChange') continue;
    const derived = dynamic !== undefined || program.targets.some(target =>
      target.nodeId === id && target.prop === control.prop && target.output !== undefined);
    // 诊断只引用模板标识，动态实例键可能包含用户数据。
    const site = { path: '$.event', nodeId: dynamic ? bindingViewId(dynamic) : id };
    const overBudget: WriteDiagnostic = { ...site, message: '修复控件试算超出预算' };
    const beforeEvaluate = () => budget.takeEvaluation() ? undefined : overBudget;
    let noChange: ProbeFailure | undefined;
    for (const event of differentControlEvents(node)) {
      if (!isActive()) return;
      if ((!noChange && ++probes > maxProbedControls) || !budget.hasTime()) return { phase: 'evaluation', diagnostic: overBudget };

      const input = readControlEvent(event);
      if (!input.ok) return { phase: 'event', diagnostic: { ...input.diagnostic, nodeId: site.nodeId } };
      const resolved = resolveControlEvent(program, trial.tree, input.event, dynamic);
      if (!resolved.ok) return { phase: 'event', diagnostic: { ...resolved.diagnostic, nodeId: site.nodeId } };
      const { state: stateId, action } = resolved.binding;
      if (action) {
        const blocked = beforeEvaluate();
        if (blocked) return { phase: 'evaluation', diagnostic: blocked };
      }
      const write = action ? await evaluateActionWrite(engine, state, action, stateId, input.event, dynamic?.target)
        : prepareStateWrite(state, stateId, event.value);
      if (!isActive()) return;
      if (!write.ok) return { ...write, diagnostic: { ...write.diagnostic, nodeId: site.nodeId } };
      const { nextState } = write;
      const stateError = stateBudgetError(nextState, stateId);
      if (stateError) return { phase: 'state', diagnostic: { ...stateError, nodeId: site.nodeId } };

      const changed = (name: string) => !sameData(state[name], nextState[name]);
      const changedBinding = derived && action ? action.writes.some(changed) : changed(stateId);
      const unchanged: ProbeFailure = { phase: 'event', diagnostic: { ...site, stateId, message: '修复控件的输入未改变绑定状态和可见值' } };
      if (!changedBinding) {
        // 合法回调可能忽略某个输入。只在完全没有写入效果时改用另一个输入。
        if (!action || action.writes.some(changed)) return unchanged;
        noChange = unchanged;
        continue;
      }

      const updated = await materialize(engine, program, nextState, trial.bindings, () => 'probe_' + ++eventSerial,
        recoverAppearance, { active: isActive, beforeEvaluate });
      if (!isActive()) return;
      if (!updated.ok) return { ...updated, diagnostic: { ...updated.diagnostic, nodeId: site.nodeId, stateId } };
      if (!budget.hasTime()) return { phase: 'evaluation', diagnostic: overBudget };
      const updatedNode = findActiveNode(updated.tree, id);
      if (updatedNode?.type !== node.type || sameReadout(node, updatedNode, control.prop)) return unchanged;
      noChange = undefined;
      break;
    }
    if (noChange) return noChange;
  }
}
