import type { JSXElement } from '@babel/types';
import type { SourceItem } from '@iui/parser';
import { componentMetadata, type UINode } from '@iui/protocol';
import { CompileLimitError } from './diagnostic';

export const maxTemplateDepth = 64;
export const maxTemplateNodes = 1024;

type Markdown = Extract<SourceItem, { kind: 'markdown' }>;
type ElementIdentity = { nodeId: string; eventId?: string };

export type IdentityPlan = {
  elements: ReadonlyMap<number, ElementIdentity>;
  markdown: ReadonlyMap<Markdown, string>;
};

export function createIdentityPlan(items: SourceItem[]): IdentityPlan {
  const elements = new Map<number, ElementIdentity>();
  const markdown = new Map<Markdown, string>();
  let nodeCount = 1; // 根节点固定为 root。
  let eventCount = 0;

  function reserveNode(line: number, column?: number): string {
    if (nodeCount >= maxTemplateNodes) {
      throw new CompileLimitError('compile', line, `模板最多 ${maxTemplateNodes} 个节点`, column);
    }
    return `n${nodeCount++}`;
  }

  function visit(node: JSXElement, depth: number): void {
    const { name, loc } = node.openingElement;
    const line = loc?.start.line ?? 1;
    const column = loc ? loc.start.column + 1 : undefined;
    if (depth > maxTemplateDepth) {
      throw new CompileLimitError('compile', line, `模板最多 ${maxTemplateDepth} 层`, column);
    }
    const nodeId = reserveNode(line, column);
    const control = name.type === 'JSXIdentifier' && Object.hasOwn(componentMetadata, name.name)
      && componentMetadata[name.name as UINode['type']].control;
    const eventId = control ? `e${++eventCount}` : undefined;
    // 原文偏移只索引同一次解析得到的节点。身份按未裁剪的结构分配。
    if (node.start != null) elements.set(node.start, { nodeId, eventId });
    for (const child of node.children) {
      if (child.type === 'JSXElement') visit(child, depth + 1);
    }
  }

  for (const item of items) {
    if (item.kind === 'jsx') visit(item.node, 2);
    else if (item.kind === 'markdown') markdown.set(item, reserveNode(item.line));
  }
  return { elements, markdown };
}
