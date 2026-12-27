import { maxTemplateDepth, maxTemplateNodes, readProgramInput } from './program-input';
import { controlTarget, recordOutputKind, rejectCollectionState, targetKind, type TargetKind } from './program-targets';
import type { Diagnostic, ProgramSnapshot, Scalar, UINode } from './types';
import { validateTree } from './validate-tree';
import {
  ValidationError, atField, atIndex, checkFields, fail, readArray, readEventId, readNonEmptyString, readObject, readString,
  type Site,
} from './validation-data';

type ProgramTarget = ProgramSnapshot['targets'][number];
type ProgramBinding = ProgramSnapshot['bindings'][number];
type IndexedNode = { node: UINode; site: Site };
type TargetIndex = Map<string, Map<string, ProgramTarget>>;

const reservedNames = new Set(['__proto__', 'constructor', 'prototype']);

function readName(value: unknown, site: Site): string {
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

function readStates(input: unknown, site: Site): Record<string, Scalar> {
  return Object.fromEntries(Object.entries(readObject(input, site)).map(([name, value]) => {
    const field = atField(site, name);
    if (name === '$event') fail(field, '不能使用保留的状态名');
    return [readName(name, field), readScalar(value, field)];
  }));
}

function readOutputs(input: unknown, site: Site): Set<string> {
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

function indexTree(node: UINode, site: Site, depth: number, nodes: Map<string, IndexedNode>): void {
  const nodeSite = { path: site.path, nodeId: node.id };
  if (depth > maxTemplateDepth) {
    fail(nodeSite, `模板最多 ${maxTemplateDepth} 层`);
  }
  if (nodes.size >= maxTemplateNodes) {
    fail(nodeSite, `模板最多 ${maxTemplateNodes} 个节点`);
  }
  nodes.set(node.id, { node, site: nodeSite });
  for (const [index, child] of (node.children ?? []).entries()) {
    indexTree(child, atIndex(atField(nodeSite, 'children'), index), depth + 1, nodes);
  }
}

function lookupNode(nodeId: string, nodes: Map<string, IndexedNode>, site: Site): UINode {
  const indexed = nodes.get(nodeId);
  if (indexed === undefined) {
    fail(atField(site, 'nodeId'), '引用的节点不存在');
  }
  return indexed.node;
}

function lookupState(name: string, states: Record<string, Scalar>, site: Site): Scalar {
  if (!Object.hasOwn(states, name)) {
    fail(site, '引用的状态未声明');
  }
  return states[name];
}

function readTargets(
  input: unknown, site: Site, nodes: Map<string, IndexedNode>, states: Record<string, Scalar>, outputs: Set<string>,
): { targets: ProgramTarget[]; targetIndex: TargetIndex } {
  const targetIndex: TargetIndex = new Map();
  const outputKinds = new Map<string, TargetKind>();
  const targets = readArray(input, site).map((item, index): ProgramTarget => {
    const itemSite = atIndex(site, index);
    const data = readObject(item, itemSite);
    const nodeId = readNonEmptyString(data.nodeId, atField(itemSite, 'nodeId'));
    const targetSite = { ...itemSite, nodeId };
    checkFields(data, ['nodeId', 'prop', 'state', 'output'], targetSite);
    const node = lookupNode(nodeId, nodes, targetSite);
    const propSite = atField(targetSite, 'prop');
    const prop = readNonEmptyString(data.prop, propSite);
    const kind = targetKind(node, prop);
    if (kind === undefined) {
      fail(propSite, '此节点属性不支持程序目标');
    }
    const nodeTargets = targetIndex.get(nodeId) ?? new Map<string, ProgramTarget>();
    if (nodeTargets.has(prop)) {
      fail(propSite, '同一节点属性不能声明多个目标');
    }

    const stateSite = atField(targetSite, 'state');
    const outputSite = atField(targetSite, 'output');
    const base = { nodeId, prop };
    let target: ProgramTarget;
    if (Object.hasOwn(data, 'output')) {
      if (Object.hasOwn(data, 'state')) {
        fail(outputSite, 'state 和 output 只能声明其中之一');
      }
      const output = readName(data.output, outputSite);
      if (!outputs.has(output)) {
        fail(outputSite, '引用的输出未声明');
      }
      recordOutputKind(outputKinds, output, kind, outputSite);
      target = { ...base, output };
    } else {
      if (!Object.hasOwn(data, 'state')) {
        fail(stateSite, '必须声明 state 或 output');
      }
      const state = readName(data.state, stateSite);
      rejectCollectionState(kind, stateSite);
      if (typeof lookupState(state, states, stateSite) !== kind) {
        fail(stateSite, '状态初值的类型与节点属性不兼容');
      }
      target = { ...base, state };
    }
    nodeTargets.set(prop, target);
    targetIndex.set(nodeId, nodeTargets);
    return target;
  });
  return { targets, targetIndex };
}

function readAction(input: unknown, state: string, states: Record<string, Scalar>, site: Site) {
  const data = readObject(input, site);
  checkFields(data, ['source', 'writes'], site);
  const source = readString(data.source, atField(site, 'source'));
  const writesSite = atField(site, 'writes');
  const writes = new Set<string>();
  for (const [index, item] of readArray(data.writes, writesSite).entries()) {
    const itemSite = atIndex(writesSite, index);
    const name = readName(item, itemSite);
    lookupState(name, states, itemSite);
    if (writes.has(name)) fail(itemSite, '写入状态不能重复');
    writes.add(name);
  }
  if (writes.size === 0) fail(writesSite, '必须声明至少一个写入状态');
  if (!writes.has(state)) fail(writesSite, '写入状态必须包含当前控件绑定的状态');
  return { source, writes: [...writes] };
}

function readBindings(
  input: unknown, site: Site, nodes: Map<string, IndexedNode>, states: Record<string, Scalar>, targets: TargetIndex,
): ProgramBinding[] {
  const boundNodes = new Set<string>();
  const bindings = readArray(input, site).map((item, index): ProgramBinding => {
    const itemSite = atIndex(site, index);
    const data = readObject(item, itemSite);
    const nodeId = readNonEmptyString(data.nodeId, atField(itemSite, 'nodeId'));
    const bindingSite = { ...itemSite, nodeId };
    checkFields(data, ['nodeId', 'eventId', 'state', 'value', 'action'], bindingSite);
    const control = controlTarget(lookupNode(nodeId, nodes, bindingSite));
    const eventSite = atField(bindingSite, 'eventId');
    const eventId = readEventId(data.eventId, eventSite);
    if (control === undefined || control.eventId !== eventId) {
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
    if (typeof initial !== control.kind) {
      fail(stateSite, '事件载荷的类型与状态初值不兼容');
    }
    if (targets.get(nodeId)?.get(control.prop)?.state !== state) {
      fail(stateSite, `控件的 ${control.prop} 必须直接读取同一状态`);
    }
    return hasAction ? { ...base, action: readAction(data.action, state, states, actionSite) } : base;
  });
  for (const { node, site: nodeSite } of nodes.values()) {
    const control = controlTarget(node);
    if (control && !boundNodes.has(node.id)) {
      fail(atField(atField(nodeSite, 'props'), control.prop === undefined ? 'onClick' : 'onChange'), '控件事件缺少对应的程序绑定');
    }
  }
  return bindings;
}

export function validateProgram(input: unknown): { ok: true; program: ProgramSnapshot } | { ok: false; error: Diagnostic } {
  try {
    const site = { path: '$' };
    const data = readObject(readProgramInput(input, site), site);
    checkFields(data, ['schemaVersion', 'answerId', 'version', 'states', 'source', 'outputs', 'root', 'targets', 'bindings'], site);
    if (data.schemaVersion !== 1) {
      fail(atField(site, 'schemaVersion'), '仅支持程序格式版本 1');
    }
    const answerId = readNonEmptyString(data.answerId, atField(site, 'answerId'));
    const version = data.version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
      fail(atField(site, 'version'), '必须是正安全整数');
    }
    const states = readStates(data.states, atField(site, 'states'));
    const source = readString(data.source, atField(site, 'source'));
    const outputs = readOutputs(data.outputs, atField(site, 'outputs'));
    const rootSite = atField(site, 'root');
    const tree = validateTree(data.root);
    if (!tree.ok) {
      throw new ValidationError({ ...tree.error, path: rootSite.path + tree.error.path.slice(1) });
    }
    const nodes = new Map<string, IndexedNode>();
    indexTree(tree.tree, rootSite, 1, nodes);
    const { targets, targetIndex } = readTargets(data.targets, atField(site, 'targets'), nodes, states, outputs);
    const bindings = readBindings(data.bindings, atField(site, 'bindings'), nodes, states, targetIndex);
    return {
      ok: true,
      program: { schemaVersion: 1, answerId, version, states, source, outputs: [...outputs], root: tree.tree, targets, bindings },
    };
  } catch (error) {
    if (error instanceof ValidationError) {
      return { ok: false, error: error.diagnostic };
    }
    throw error;
  }
}
