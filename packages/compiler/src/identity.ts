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
  repairs: readonly RepairIdentity[];
};

/** 修复片段坐标来自本次有效源码。原文起点和原节点占用的编号独立于本次替换长度。 */
export type RepairIdentity = {
  start: number;
  end: number;
  originalStart: number;
  reserved: { nodes: number; events: number; eventGrants?: (string[] | null)[]; localStates?: string[] };
};

export function createIdentityPlan(items: SourceItem[], repairs: readonly RepairIdentity[] = []): IdentityPlan {
  const elements = new Map<number, ElementIdentity>();
  const markdown = new Map<Markdown, string>();
  let nodeCount = 1; // 根节点固定为 root。
  let eventCount = 0;
  let actualCount = 1;
  let current = 0;
  let within = 0;

  function countNode(line: number, column?: number) {
    if (actualCount++ >= maxTemplateNodes) {
      throw new CompileLimitError('compile', line, `模板最多 ${maxTemplateNodes} 个节点`, column, { code: 'compile.complexity-limit' });
    }
  }

  // Babel 的遍历顺序与原文一致。修复子树独立编号，外部只跨过旧子树的原有槽位。
  function repairedId(start: number) {
    while (current < repairs.length && repairs[current].end <= start) {
      current++;
      within = 0;
    }
    const range = repairs[current];
    if (!range || start < range.start) return;
    if (within === 0) {
      nodeCount += range.reserved.nodes;
      eventCount += range.reserved.events;
    }
    return `ru${range.originalStart}_${within++}`;
  }

  function visit(node: JSXElement, depth: number): void {
    const { name, loc } = node.openingElement;
    const line = loc?.start.line ?? 1;
    const column = loc ? loc.start.column + 1 : undefined;
    if (depth > maxTemplateDepth) {
      throw new CompileLimitError('compile', line, `模板最多 ${maxTemplateDepth} 层`, column, { code: 'compile.complexity-limit' });
    }
    countNode(line, column);
    const repaired = node.start == null || !repairs.length ? undefined : repairedId(node.start);
    const nodeId = repaired ?? `n${nodeCount++}`;
    const control = name.type === 'JSXIdentifier' && Object.hasOwn(componentMetadata, name.name)
      && componentMetadata[name.name as UINode['type']].control;
    const eventId = control ? (repaired ? `e${repaired}` : `e${++eventCount}`) : undefined;
    // 原文偏移只索引同一次解析得到的节点。身份按未裁剪的结构分配。
    if (node.start != null) elements.set(node.start, { nodeId, eventId });
    for (const child of node.children) {
      if (child.type === 'JSXElement') visit(child, depth + 1);
    }
  }

  for (const item of items) {
    if (item.kind === 'jsx') visit(item.node, 2);
    else if (item.kind === 'markdown') {
      countNode(item.line);
      markdown.set(item, `n${nodeCount++}`);
    }
  }
  return { elements, markdown, repairs };
}
