import { componentMetadata, type ComponentField } from './component-metadata';
import type { CollectionKind, ProgramSnapshot, UINode } from './types';
import { atField, atIndex, fail, type Site } from './validation-data';

export type TargetKind = NonNullable<ComponentField['target']>;

export function isCollectionKind(kind: string): kind is CollectionKind {
  return kind === 'number[]' || kind === 'string[]' || kind === 'string[][]';
}

export function targetKind(node: UINode, prop: string): TargetKind | undefined {
  if (node.type === 'Value' && node.props.source !== undefined && prop === 'value') return undefined;
  const { fields } = componentMetadata[node.type];
  return Object.hasOwn(fields, prop) ? fields[prop].target : undefined;
}

export function recordOutputKind(kinds: Map<string, TargetKind>, output: string, kind: TargetKind, site: Site): void {
  const previous = kinds.get(output);
  if (previous !== undefined && previous !== kind) {
    fail(site, '同一输出的目标属性类型必须一致');
  }
  kinds.set(output, kind);
}

export function rejectCollectionState(kind: TargetKind, site: Site): void {
  if (isCollectionKind(kind)) fail(site, '集合属性只能绑定派生输出');
}

// Derive the execution contract from a validated snapshot without extending its wire format.
export function collectionOutputKinds(program: ProgramSnapshot): Record<string, CollectionKind> {
  const nodes = new Map<string, UINode>();
  const pending = [program.root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    nodes.set(node.id, node);
    if (node.children) pending.push(...node.children);
  }
  const kinds = new Map<string, TargetKind>();
  const targetsSite = atField({ path: '$' }, 'targets');
  for (const [index, target] of program.targets.entries()) {
    const { nodeId, prop, output } = target;
    const site = { ...atIndex(targetsSite, index), nodeId };
    const node = nodes.get(nodeId);
    if (node === undefined) fail(atField(site, 'nodeId'), '引用的节点不存在');
    const kind = targetKind(node, prop);
    if (kind === undefined) fail(atField(site, 'prop'), '此节点属性不支持程序目标');
    if (output === undefined) rejectCollectionState(kind, atField(site, 'state'));
    else recordOutputKind(kinds, output, kind, atField(site, 'output'));
  }
  const collections: Record<string, CollectionKind> = Object.create(null);
  for (const [output, kind] of kinds) {
    if (isCollectionKind(kind)) collections[output] = kind;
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
