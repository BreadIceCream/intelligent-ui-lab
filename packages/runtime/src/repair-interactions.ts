import { componentMetadata, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { activeNodes, differentControlEvents, findActiveNode, readControlEvent, resolveControlEvent } from './control-events';
import type { ExecutionEngine, Values } from './engine';
import { evaluateActionWrite, prepareStateWrite, stateBudgetError, type WriteDiagnostic } from './event-writes';
import { materialize, type MaterializedTree } from './materialize';
import { readStateSnapshot } from './output-values';
import type { VisibleProgram } from './preserve-visible';

export type RepairProbeObservation = Readonly<{
  nodeId: string;
  code: 'probe.state-unchanged' | 'probe.control-inactive' | 'probe.readout-unchanged';
}>;
type ProbeResult = { ok: true; observations: readonly RepairProbeObservation[] } | {
  ok: false; phase: 'event' | 'state' | 'evaluation' | 'output' | 'tree'; diagnostic: WriteDiagnostic;
};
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
): Promise<ProbeResult | undefined> {
  const observations: RepairProbeObservation[] = [];
  let baselineInput: string | undefined;
  let probes = 0;
  let eventSerial = 0;
  for (const { node, dynamic } of newRepairControls(program, before, trial)) {
    const id = node.id;
    const control = componentMetadata[node.type].control;
    if (control?.event !== 'onChange') continue;
    // 诊断只引用区域标识，动态实例键可能包含用户数据。
    const site = { path: '$.event', nodeId: dynamic?.regionId ?? id };
    const overBudget: WriteDiagnostic = { ...site, message: '修复控件试算超出预算' };
    const exhausted = { ok: false, phase: 'evaluation', diagnostic: overBudget } as const;
    const beforeEvaluate = () => budget.takeEvaluation() ? undefined : overBudget;
    let observation: RepairProbeObservation['code'] | undefined;
    for (const event of differentControlEvents(node)) {
      if (!isActive()) return;
      if ((observation === undefined && ++probes > maxProbedControls) || !budget.hasTime()) return exhausted;

      const input = readControlEvent(event);
      if (!input.ok) return { ...input, phase: 'event', diagnostic: { ...input.diagnostic, nodeId: site.nodeId } };
      const resolved = resolveControlEvent(program, trial.tree, input.event, dynamic);
      if (!resolved.ok) return { ...resolved, phase: 'event', diagnostic: { ...resolved.diagnostic, nodeId: site.nodeId } };
      const { state: stateId, action } = resolved.binding;
      if (action && !budget.takeEvaluation()) return exhausted;
      const write = action ? await evaluateActionWrite(engine, state, action, stateId, input.event, dynamic?.nodeId)
        : prepareStateWrite(state, stateId, event.value);
      if (!isActive()) return;
      if (!write.ok) return { ...write, diagnostic: { ...write.diagnostic, nodeId: site.nodeId } };
      const { nextState } = write;
      const stateError = stateBudgetError(nextState, stateId);
      if (stateError) return { ok: false, phase: 'state', diagnostic: { ...stateError, nodeId: site.nodeId } };
      // 使用引擎的输入格式比较，字段顺序和负零都可能影响渲染结果。
      baselineInput ??= readStateSnapshot(state)?.json;
      const sameInput = baselineInput !== undefined && baselineInput === readStateSnapshot(nextState)?.json;
      if (!budget.hasTime()) return exhausted;
      if (sameInput) {
        observation = 'probe.state-unchanged';
        continue;
      }

      const updated = await materialize(engine, program, nextState, trial.bindings, () => 'probe_' + ++eventSerial,
        recoverAppearance, { active: isActive, beforeEvaluate });
      if (!isActive()) return;
      if (!updated.ok) return { ...updated, diagnostic: { ...updated.diagnostic, nodeId: site.nodeId, stateId } };
      if (!budget.hasTime()) return exhausted;
      const updatedNode = findActiveNode(updated.tree, id);
      observation = undefined;
      if (updatedNode?.type !== node.type || !('onChange' in updatedNode.props) || updatedNode.props.disabled) {
        observation = 'probe.control-inactive';
      } else if (sameReadout(node, updatedNode, control.prop)) {
        observation = 'probe.readout-unchanged';
      }
      break;
    }
    if (observation !== undefined) observations.push({ code: observation, nodeId: site.nodeId });
  }
  return { ok: true, observations };
}
