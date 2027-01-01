import { maxTemplateDepth, maxTemplateNodes, readProgramInput } from './program-input';
import { checkStateTarget, controlTarget, matchesControlledState, recordOutputKind, targetKind } from './program-targets';
import { lookupState } from './state-data';
import type { Diagnostic, ProgramPlan, StateValue, UINode } from './types';
import { readViews } from './validate-views';
import { validateTemplateTree } from './validate-tree';
import {
  ValidationError, atField, atIndex, checkFields, fail, readArray, readNonEmptyString, readObject, readString,
  type Site,
} from './validation-data';

import { readName, readStates, readOutputs, readBindings, type BoundControl } from './program-fields';

type ProgramTarget = ProgramPlan['targets'][number];
type IndexedNode = { node: UINode; site: Site };
type TargetIndex = Map<string, Map<string, ProgramTarget>>;

// 这里只识别输出占位。下方 readTargets、readBindings 仍核对每个目标和动作的完整契约。
function projectedControls(input: unknown, outputs: ReadonlySet<string>): ReadonlyMap<string, ReadonlySet<string>> {
  const projected = new Map<string, Set<string>>();
  if (Array.isArray(input) && outputs.size) for (const entry of input) {
    if (!entry || typeof entry !== 'object' || Object.hasOwn(entry, 'state')) continue;
    const { nodeId, prop, output } = entry as Record<string, unknown>;
    if (typeof nodeId !== 'string' || (prop !== 'value' && prop !== 'checked') ||
        typeof output !== 'string' || !outputs.has(output)) continue;
    const properties = projected.get(nodeId) ?? new Set<string>();
    properties.add(prop);
    projected.set(nodeId, properties);
  }
  return projected;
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

function readTargets(
  input: unknown, site: Site, nodes: Map<string, IndexedNode>, states: Record<string, StateValue>, outputs: Set<string>,
): { targets: ProgramTarget[]; targetIndex: TargetIndex } {
  const targetIndex: TargetIndex = new Map();
  const outputKinds: Parameters<typeof recordOutputKind>[0] = new Map();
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
      checkStateTarget(node, prop, kind, stateSite);
      if (!matchesControlledState(lookupState(state, states, stateSite), kind)) {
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

export function validatePlan(input: unknown): { ok: true; program: ProgramPlan } | { ok: false; error: Diagnostic } {
  try {
    const site = { path: '$' };
    const data = readObject(readProgramInput(input, site), site);
    checkFields(data, ['schemaVersion', 'answerId', 'version', 'states', 'source', 'outputs', 'root', 'targets', 'bindings', 'views'], site);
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
    const tree = validateTemplateTree(data.root, projectedControls(data.targets, outputs));
    if (!tree.ok) {
      throw new ValidationError({ ...tree.error, path: rootSite.path + tree.error.path.slice(1) }, tree.error.reason);
    }
    const nodes = new Map<string, IndexedNode>();
    indexTree(tree.tree, rootSite, 1, nodes);
    const { targets, targetIndex } = readTargets(data.targets, atField(site, 'targets'), nodes, states, outputs);
    const controls = new Map<string, BoundControl>();
    for (const [id, indexed] of nodes) {
      const control = controlTarget(indexed.node);
      if (!control) continue;
      const target = control.prop ? targetIndex.get(id)?.get(control.prop) : undefined;
      controls.set(id, { ...control, read: target ? target.state : undefined,
        derived: !!target?.output, site: indexed.site });
    }
    const bindings = readBindings(data.bindings, atField(site, 'bindings'), controls, states, nodes);
    const views = Object.hasOwn(data, 'views') ? readViews(data.views, atField(site, 'views'), nodes, states) : undefined;
    return {
      ok: true,
      program: {
        schemaVersion: 1, answerId, version, states, source, outputs: [...outputs], root: tree.tree, targets, bindings,
        ...(views === undefined ? {} : { views }),
      },
    };
  } catch (error) {
    if (error instanceof ValidationError) {
      return { ok: false, error: error.diagnostic };
    }
    throw error;
  }
}
