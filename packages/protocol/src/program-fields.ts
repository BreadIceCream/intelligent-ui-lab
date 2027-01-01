import type { ProgramPlan, Scalar, StateValue } from './types';
import { lookupState, readStateValue, readStateWrites, readTransaction } from './state-data';
import { matchesControlledState, type TargetKind } from './program-targets';
import {
  ValidationError, atField, atIndex, checkFields, fail, readArray, readEventId, readNonEmptyString, readObject, readString,
  type Site,
} from './validation-data';

type ProgramBinding = ProgramPlan['bindings'][number];

const reservedNames = new Set(['__proto__', 'constructor', 'prototype']);

export function readName(value: unknown, site: Site): string {
  const name = readNonEmptyString(value, site);
  if (reservedNames.has(name)) {
    fail(site, '不能使用保留的属性名');
  }
  return name;
}

function readScalar(value: unknown, site: Site): Scalar {
  if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
    return value;
  }
  return fail(site, '只能使用字符串、布尔值或有限数值');
}

export function readStates(input: unknown, site: Site): Record<string, StateValue> {
  const states = readStateValue(input, site);
  if (typeof states !== 'object' || Array.isArray(states)) fail(site, '必须是普通对象');
  for (const name of Object.keys(states)) readNonEmptyString(name, atField(site, name));
  return states;
}

/** 尚不能发布完整程序时，也按程序校验器的同一组规则核对状态、结构和总预算。 */
export function normalizeProgramStates(input: unknown): ProgramPlan['states'] | undefined {
  try {
    return readStates(input, { path: '$.states' });
  } catch (error) {
    if (error instanceof ValidationError) return;
    throw error;
  }
}

export function readOutputs(input: unknown, site: Site): Set<string> {
  const outputs = new Set<string>();
  for (const [index, item] of readArray(input, site).entries()) {
    const field = atIndex(site, index);
    const name = readName(item, field);
    if (outputs.has(name)) {
      fail(field, '输出名不能重复');
    }
    outputs.add(name);
  }
  return outputs;
}

function readAction(input: unknown, state: string, states: Record<string, StateValue>, site: Site) {
  const data = readObject(input, site);
  checkFields(data, ['source', 'writes', 'transaction'], site);
  const source = readString(data.source, atField(site, 'source'));
  const writesSite = atField(site, 'writes');
  const writes = readStateWrites(data.writes, states, writesSite);
  if (!data.transaction && !writes.includes(state)) fail(writesSite, '写入状态必须包含当前控件绑定的状态');
  return { source, writes, ...readTransaction(data, site) };
}

export type BoundControl = {
  eventId?: string;
  prop?: string;
  kind?: TargetKind;
  read?: string;
  derived?: boolean;
  site: Site;
};

export function readBindings(
  input: unknown, site: Site, controls: Map<string, BoundControl>, states: Record<string, StateValue>, nodes: { has(id: string): boolean },
): ProgramBinding[] {
  const boundNodes = new Set<string>();
  const bindings = readArray(input, site).map((item, index): ProgramBinding => {
    const itemSite = atIndex(site, index);
    const data = readObject(item, itemSite);
    const nodeId = readNonEmptyString(data.nodeId, atField(itemSite, 'nodeId'));
    const bindingSite = { ...itemSite, nodeId };
    checkFields(data, ['nodeId', 'eventId', 'state', 'value', 'action'], bindingSite);
    if (!nodes.has(nodeId)) fail(atField(bindingSite, 'nodeId'), '引用的节点不存在');
    const control = controls.get(nodeId);
    const eventSite = atField(bindingSite, 'eventId');
    const eventId = readEventId(data.eventId, eventSite);
    if (control === undefined || (control.eventId !== undefined && control.eventId !== eventId)) {
      fail(eventSite, '事件未与该节点的控件绑定匹配');
    }
    if (boundNodes.has(nodeId)) {
      fail(eventSite, '同一节点的事件绑定不能重复');
    }
    boundNodes.add(nodeId);

    const stateSite = atField(bindingSite, 'state');
    const state = readName(data.state, stateSite);
    const initial = lookupState(state, states, stateSite);
    const valueSite = atField(bindingSite, 'value');
    const actionSite = atField(bindingSite, 'action');
    const base = { nodeId, eventId, state };
    const hasAction = Object.hasOwn(data, 'action');
    if (hasAction && Object.hasOwn(data, 'value')) fail(actionSite, 'action 和 value 只能声明其中之一');
    if (control.prop === undefined) {
      if (hasAction) return { ...base, action: readAction(data.action, state, states, actionSite) };
      const value = readScalar(data.value, valueSite);
      if (typeof value !== typeof initial) {
        fail(valueSite, '点击常量的类型与状态初值不兼容');
      }
      return { ...base, value };
    }
    if (Object.hasOwn(data, 'value')) {
      fail(valueSite, '只有点击事件可以声明写入常量');
    }
    if (control.derived && hasAction) {
      return { ...base, action: readAction(data.action, state, states, actionSite) };
    }
    if (!matchesControlledState(initial, control.kind!)) {
      fail(stateSite, '事件载荷的类型与状态初值不兼容');
    }
    if (control.read !== state) {
      fail(stateSite, `控件的 ${control.prop} 必须直接读取同一状态`);
    }
    return hasAction ? { ...base, action: readAction(data.action, state, states, actionSite) } : base;
  });
  for (const [id, control] of controls) {
    if (!boundNodes.has(id)) {
      fail(atField(atField(control.site, 'props'), control.prop === undefined ? 'onClick' : 'onChange'), '控件事件缺少对应的程序绑定');
    }
  }
  return bindings;
}
