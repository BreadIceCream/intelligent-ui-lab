import { componentMetadata, type ComponentField } from './component-metadata';
import type { CollectionKind, ProgramSnapshot, StateValue, UINode } from './types';
import { atField, atIndex, fail, type Site } from './validation-data';

export type TargetKind = NonNullable<ComponentField['target']>;
type OutputKind = TargetKind | 'stringOption[]';
type CollectionOutputKind = CollectionKind | 'stringOption[]';

export function isCollectionKind(kind: string): kind is CollectionKind {
  return kind === 'number[]' || kind === 'string[]' || kind === 'string[][]' || kind === 'option[]';
}

export function targetKind(node: UINode, prop: string): TargetKind | undefined {
  if (node.type === 'Value' && node.props.source !== undefined && prop === 'value') return undefined;
  const { fields } = componentMetadata[node.type];
  return Object.hasOwn(fields, prop) ? fields[prop].target : undefined;
}

export function recordOutputKind(kinds: Map<string, OutputKind>, output: string, kind: TargetKind, site: Site): void {
  const previous = kinds.get(output);
  if (previous !== undefined && previous !== kind) {
    // 共享输出仍需遵守选择项的非空和唯一约束，并拒绝字符串集合不支持的选项记录。
    if ((previous === 'stringOption[]' || previous === 'string[]' || previous === 'option[]') &&
        (kind === 'string[]' || kind === 'option[]')) {
      kinds.set(output, 'stringOption[]');
      return;
    }
    fail(site, '同一输出的目标属性类型必须一致');
  }
  kinds.set(output, kind);
}

export function checkStateTarget(node: UINode, prop: string, kind: TargetKind, site: Site): void {
  if (!isCollectionKind(kind)) return;
  const { control } = componentMetadata[node.type];
  if (control?.event !== 'onChange' || control.prop !== prop || control.kind !== kind) {
    fail(site, '集合属性只能绑定派生输出');
  }
}

// 传入的是已经按程序预算复制并验证过的状态字面数据。
export function matchesControlledState(value: StateValue, kind: TargetKind): boolean {
  if (kind === 'number[]') return Array.isArray(value) && value.length === 2 &&
    value.every(item => typeof item === 'number') && value[0] <= value[1];
  if (kind === 'string[]') return Array.isArray(value) && value.every(item => typeof item === 'string') &&
    new Set(value).size === value.length;
  return typeof value === kind;
}

// Derive the execution contract from a validated snapshot without extending its wire format.
export function collectionOutputKinds(program: ProgramSnapshot): Record<string, CollectionOutputKind> {
  const nodes = new Map<string, UINode>();
  const pending = [program.root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    nodes.set(node.id, node);
    if (node.children) pending.push(...node.children);
  }
  const kinds = new Map<string, OutputKind>();
  const targetsSite = atField({ path: '$' }, 'targets');
  for (const [index, target] of program.targets.entries()) {
    const { nodeId, prop, output } = target;
    const site = { ...atIndex(targetsSite, index), nodeId };
    const node = nodes.get(nodeId);
    if (node === undefined) fail(atField(site, 'nodeId'), '引用的节点不存在');
    const kind = targetKind(node, prop);
    if (kind === undefined) fail(atField(site, 'prop'), '此节点属性不支持程序目标');
    if (output === undefined) checkStateTarget(node, prop, kind, atField(site, 'state'));
    else recordOutputKind(kinds, output, kind, atField(site, 'output'));
  }
  const collections: Record<string, CollectionOutputKind> = Object.create(null);
  for (const [output, kind] of kinds) {
    if (kind === 'stringOption[]' || isCollectionKind(kind)) collections[output] = kind;
  }
  return collections;
}

export function controlTarget(node: UINode) {
  const { control } = componentMetadata[node.type];
  if (control?.event === 'onChange' && 'onChange' in node.props) {
    return { eventId: node.props.onChange, prop: control.prop, kind: control.kind };
  }
  if (control?.event === 'onClick' && 'onClick' in node.props) return { eventId: node.props.onClick };
}
