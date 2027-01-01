import {
  componentMetadata, maxTemplateDepth, maxTemplateNodes, normalizeVisualValue, readDynamicNodeId, validateTree,
  type Diagnostic, type ProgramSnapshot, type StateValue, type UINode,
} from '@iui/protocol';
import type { Values } from './engine';
import { isScalar } from './output-values';
import { sameData } from './reuse-tree';

type Binding = ProgramSnapshot['bindings'][number];
export type DynamicBinding = Extract<Binding, { action: object }> & { regionId: string };
export type VisualRecovery = Readonly<{
  /** 动态节点使用结果树路径，避免记录包含求值数据的列表键。 */
  nodeId: string;
  component: UINode['type'];
  prop: string;
  code: NonNullable<ReturnType<typeof normalizeVisualValue>>['code'];
}>;

type DynamicId = NonNullable<ReturnType<typeof readDynamicNodeId>>;
type Rendered = {
  ok: true;
  tree: UINode;
  bindings: Map<string, DynamicBinding>;
  visualRecoveries: readonly VisualRecovery[];
  visualRecoveryCount: number;
} | { ok: false; phase: 'tree'; diagnostic: Diagnostic };

class RenderError extends Error {
  constructor(readonly diagnostic: Diagnostic) { super(diagnostic.message); }
}

function fail(path: string, message: string, nodeId?: string): never {
  throw new RenderError(nodeId === undefined ? { path, message } : { path, message, nodeId });
}

function isRecord(value: StateValue | undefined): value is Record<string, StateValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function followsParent(node: DynamicId, parent: DynamicId | undefined): boolean {
  if (!parent) return node.path.length === 1;
  return node.regionId === parent.regionId && node.path.length === parent.path.length + 1 &&
    parent.path.every(([site, key], index) => node.path[index][0] === site && node.path[index][1] === key);
}

const maxVisualRecoveries = 64;
const maxRecoveryNodeIdLength = 128;

/** 在引擎的数据校验之后检查站点权限，直接对返回树发放动态事件并校验组件。 */
export function readRender(
  program: ProgramSnapshot,
  state: Readonly<Values>,
  root: StateValue,
  prior: ReadonlyMap<string, DynamicBinding>,
  nextEvent: () => string,
  recoverAppearance: boolean,
): Rendered {
  const sites = new Map(program.sites.map(site => [site.id, site]));
  const regions = new Map(program.regions.map(region => [region.id, region.sites]));
  const staticBindings = new Map(program.bindings.map(binding => [binding.nodeId, binding]));
  const bindings = new Map<string, DynamicBinding>();
  const ids = new Set<string>();
  const visualRecoveries: VisualRecovery[] = [];
  let visualRecoveryCount = 0;

  function visit(value: StateValue, path: string, depth: number, siblings: Map<string, Set<string>>, parent?: DynamicId): void {
    if (ids.size >= maxTemplateNodes || depth > maxTemplateDepth) fail(path, '结果树超出节点数或层级上限');
    if (!isRecord(value) || Object.keys(value).some(key => key !== 'id' && key !== 'type' && key !== 'props' && key !== 'children')) {
      fail(path, '节点格式不正确');
    }
    const { id, type, props, children } = value;
    if (typeof id !== 'string' || !id.trim()) fail(`${path}.id`, '节点标识不能为空');
    const staticSite = sites.get(id);
    const dynamicId = staticSite ? undefined : readDynamicNodeId(id);
    const nodeId = staticSite?.id ?? dynamicId?.regionId;
    if (ids.has(id)) fail(`${path}.id`, '同一棵树中存在重复的节点 ID', nodeId);
    ids.add(id);

    const step = dynamicId?.path.at(-1);
    const dynamicSite = dynamicId && step ? regions.get(dynamicId.regionId)?.[step[0]] : undefined;
    const site = staticSite ?? dynamicSite;
    if (!site || (dynamicId ? depth === 1 || !followsParent(dynamicId, parent) : parent !== undefined)) {
      fail(`${path}.id`, '节点没有对应的授权站点或动态路径不匹配', nodeId);
    }
    const key = step?.[1];
    if (dynamicId && typeof key === 'string') {
      const keys = siblings.get(dynamicId.regionId) ?? new Set<string>();
      if (keys.has(key)) fail(`${path}.id`, '同层列表需要唯一且稳定的 key', nodeId);
      keys.add(key);
      siblings.set(dynamicId.regionId, keys);
    }
    if (type !== site.type) fail(`${path}.type`, '组件类型与授权不匹配', nodeId);
    if (!isRecord(props)) fail(`${path}.props`, '组件属性必须是普通数据对象', nodeId);
    const { control, fields, jsxFields, container } = componentMetadata[site.type];
    if (dynamicId) {
      for (const name of Object.keys(props)) {
        if (!Object.hasOwn(jsxFields, name)) fail(`${path}.props.${name}`, '动态组件属性未获授权', nodeId);
      }
    }
    for (const name of site.fields) {
      if (!Object.hasOwn(props, name)) fail(`${path}.props.${name}`, '缺少声明的计算属性', nodeId);
      const field = fields[name];
      const current = props[name];
      if (!recoverAppearance || !field.recovery || !isScalar(current)) continue;
      const recovery = normalizeVisualValue(field, current);
      if (recovery === undefined) continue;
      const replacement = recovery.code === 'visual.omit' ? field.defaultValue : recovery.value;
      if (replacement === undefined) delete props[name];
      else props[name] = replacement;
      visualRecoveryCount++;
      if (visualRecoveries.length < maxVisualRecoveries) {
        visualRecoveries.push({
          nodeId: dynamicId || id.length > maxRecoveryNodeIdLength ? path : id,
          component: site.type, prop: name, code: recovery.code,
        });
      }
    }
    if (control) {
      const eventPath = `${path}.props.${control.event}`;
      if (dynamicId) {
        const writes = dynamicSite?.writes;
        if (!writes?.length || Object.hasOwn(props, control.event)) fail(eventPath, '动态事件缺少授权或包含客体标识', nodeId);
        const eventId = prior.get(id)?.eventId ?? nextEvent();
        props[control.event] = eventId;
        bindings.set(id, { nodeId: id, eventId, regionId: dynamicId.regionId, state: writes[0], action: { source: program.source, writes, ...(dynamicSite?.transaction && { transaction: true }) } });
      } else {
        const binding = staticBindings.get(id);
        if (!binding || binding.eventId !== props[control.event]) fail(eventPath, '静态事件与授权不匹配', nodeId);
        if (control.event === 'onChange' && staticSite?.read !== undefined && !sameData(props[control.prop], state[staticSite.read])) {
          fail(`${path}.props.${control.prop}`, '控件值与授权读取的状态不匹配', nodeId);
        }
      }
    }
    if (container) {
      if (!Array.isArray(children)) fail(`${path}.children`, '容器子节点必须是数组', nodeId);
      if (type === 'Show' && props.when === false && children.length) fail(`${path}.children`, '隐藏分支不能提交子节点', nodeId);
      const childKeys = new Map<string, Set<string>>();
      children.forEach((child, i) => visit(child, `${path}.children[${i}]`, depth + 1, childKeys, dynamicId));
    } else if (Object.hasOwn(value, 'children')) {
      fail(`${path}.children`, '此组件不能包含子节点', nodeId);
    }
  }

  try {
    visit(root, '$.root', 1, new Map());
    const rendered = validateTree(root);
    if (!rendered.ok) {
      const { path, message, nodeId } = rendered.error;
      fail('$.root' + path.slice(1), message, readDynamicNodeId(nodeId)?.regionId ?? nodeId);
    }
    return { ok: true, tree: rendered.tree, bindings, visualRecoveries, visualRecoveryCount };
  } catch (error) {
    if (!(error instanceof RenderError)) throw error;
    return { ok: false, phase: 'tree', diagnostic: error.diagnostic };
  }
}
