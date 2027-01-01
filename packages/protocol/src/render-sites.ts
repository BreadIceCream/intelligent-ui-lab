import type { ProgramSnapshot, UINode } from './types';

// 编译阶段只需要结构，发布后再从已校验的 UINode 生成同序授权表。
export interface SiteNode {
  id: string;
  type: string;
  props: Record<string, unknown>;
  children?: SiteNode[];
}

export type RenderSite<T = UINode> = {
  node: T;
  fields: ProgramSnapshot['targets'];
  parent: number;
  slots: number[];
};

export function renderSites<T extends { id: string; children?: T[] }>(
  program: Pick<ProgramSnapshot, 'targets' | 'views'> & { root: T },
) {
  const sites: RenderSite<T>[] = [];
  const index = new Map<string, number>();
  function visit(node: T, parent: number) {
    const id = sites.length;
    index.set(node.id, id);
    sites.push({ node, fields: [], parent, slots: [] });
    for (const child of node.children ?? []) visit(child, id);
  }
  visit(program.root, -1);
  for (const field of program.targets) sites[index.get(field.nodeId)!].fields.push(field);
  program.views?.forEach((view, i) => sites[index.get(view.parentId)!].slots.push(i));
  return sites;
}
