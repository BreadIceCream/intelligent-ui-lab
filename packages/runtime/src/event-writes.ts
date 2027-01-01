import { isStateValue, sameStateKind, type Diagnostic, type ProgramSnapshot, type StateValue, type UIEvent } from '@iui/protocol';
import type { ExecutionEngine, Values } from './engine';
import { evaluateOutputs } from './materialize';

type EventAction = NonNullable<ProgramSnapshot['bindings'][number]['action']>;
export type WriteDiagnostic = Diagnostic & { stateId?: string };
type StateWrite = { ok: true; nextState: Values } | {
  ok: false; phase: 'state' | 'evaluation' | 'output' | 'tree'; diagnostic: WriteDiagnostic;
};

export function prepareStateWrite(state: Readonly<Values>, stateId: string, value: StateValue | undefined): StateWrite {
  const site = { path: `$.states[${JSON.stringify(stateId)}]`, stateId };
  if (!Object.hasOwn(state, stateId)) {
    return { ok: false, phase: 'state', diagnostic: { ...site, message: '状态未声明' } };
  }
  if (value === undefined || !sameStateKind(value, state[stateId])) {
    return { ok: false, phase: 'state', diagnostic: { ...site, message: '写入值必须符合声明的状态类型' } };
  }
  return { ok: true, nextState: { ...state, [stateId]: value } };
}

export async function evaluateActionWrite(engine: ExecutionEngine, state: Readonly<Values>,
  action: EventAction, stateId: string, event: UIEvent, target?: string,
): Promise<StateWrite> {
  const input = { ...state, ...(event.type === 'click' ? {} : { $event: event.value }), ...(target ? { $target: target } : {}) };
  const kinds: Record<string, 'data'> = Object.create(null);
  for (const id of action.writes) if (typeof state[id] === 'object') kinds[id] = 'data';
  const result = action.transaction
    ? await evaluateOutputs(engine, action.source, input, ['$changes'], { $changes: 'data' })
    : await evaluateOutputs(engine, action.source, input, action.writes, kinds);

  const site = { path: '$.event.action', nodeId: event.nodeId, stateId };
  if (!result.ok) return { ok: false, phase: result.phase, diagnostic: { ...site, message: result.diagnostic.message } };
  const changes = action.transaction ? result.outputs.$changes : result.outputs;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    return { ok: false, phase: 'state', diagnostic: { ...site, message: '事件必须返回状态变更记录' } };
  }
  const grant = new Set(action.writes);
  for (const [id, value] of Object.entries(changes)) {
    if (!grant.has(id) || id === '$event' || !Object.hasOwn(state, id)) {
      return { ok: false, phase: 'state', diagnostic: { ...site, message: '动作只能写入已声明的状态' } };
    }
    if (!sameStateKind(value, state[id])) {
      return { ok: false, phase: 'state', diagnostic: { ...site, stateId: id, message: '写入值必须符合声明的状态类型' } };
    }
  }
  return { ok: true, nextState: { ...state, ...changes } };
}

export function stateBudgetError(state: Values, stateId: string): WriteDiagnostic | undefined {
  if (!isStateValue(state)) return { path: '$.states', stateId, message: '状态超出数据预算' };
}
