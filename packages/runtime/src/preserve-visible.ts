import { componentMetadata, type ProgramSnapshot, type UINode } from '@iui/protocol';
import type { DynamicBinding } from './render-program';
import { sameData } from './reuse-tree';

export type VisibleProgram = {
  program: ProgramSnapshot;
  tree: UINode;
  dynamicBindings: ReadonlyMap<string, DynamicBinding>;
};

function preservesProps(before: UINode, after: UINode, dynamic: boolean) {
  if (before.type === 'Markdown' && after.type === 'Markdown') {
    const { content: oldText, ...oldProps } = before.props;
    const { content: newText, ...newProps } = after.props;
    return newText.startsWith(oldText) && sameData(oldProps, newProps);
  }
  const event = dynamic && componentMetadata[before.type].control?.event;
  if (!event) return sameData(before.props, after.props);
  const { [event]: _oldEvent, ...oldProps } = before.props as Record<string, unknown>;
  const { [event]: _newEvent, ...newProps } = after.props as Record<string, unknown>;
  return sameData(oldProps, newProps);
}

/** 在同一份用户状态下保留已有节点、顺序、显示数据和事件权限。 */
export function preservesVisible(before: VisibleProgram, after: VisibleProgram): boolean {
  const oldSites = new Map(before.program.sites.map(site => [site.id, site]));
  const newSites = new Map(after.program.sites.map(site => [site.id, site]));
  const oldBindings = new Map(before.program.bindings.map(binding => [binding.nodeId, binding]));
  const newBindings = new Map(after.program.bindings.map(binding => [binding.nodeId, binding]));

  function visit(oldNode: UINode, newNode: UINode): boolean {
    const { id } = oldNode;
    if (newNode.id !== id || oldNode.type !== newNode.type) return false;
    const oldSite = oldSites.get(id);
    const newSite = newSites.get(id);
    if (oldSite?.read !== newSite?.read || oldSite?.fields.length !== newSite?.fields.length ||
        oldSite?.fields.some(field => !newSite?.fields.includes(field))) return false;

    const oldDynamic = before.dynamicBindings.get(id);
    const newDynamic = after.dynamicBindings.get(id);
    if (oldDynamic?.regionId !== newDynamic?.regionId || !preservesProps(oldNode, newNode, oldDynamic !== undefined)) return false;
    const oldBinding = oldDynamic ?? oldBindings.get(id);
    const newBinding = newDynamic ?? newBindings.get(id);
    if (oldBinding?.state !== newBinding?.state || !Object.is(oldBinding?.value, newBinding?.value) ||
        (!oldDynamic && oldBinding?.eventId !== newBinding?.eventId) ||
        !sameData(oldBinding?.action?.writes, newBinding?.action?.writes)) return false;

    const children = oldNode.children ?? [];
    let next = 0;
    for (const child of newNode.children ?? []) {
      if (child.id !== children[next]?.id) continue;
      if (!visit(children[next], child)) return false;
      next++;
    }
    return next === children.length;
  }

  return visit(before.tree, after.tree);
}
