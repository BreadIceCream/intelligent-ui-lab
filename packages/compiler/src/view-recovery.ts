import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import { CompileError, CompileLimitError } from './diagnostic';
import { compileItems } from './program';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;
const viewData = Symbol('viewData');

export const maxSkippedElements = 16;

// 按原文偏移裁剪并保留共享 AST，后续追加时仍可复用完整块。
export function omitElements(items: SourceItem[], skipped: ReadonlySet<number>) {
  function keep(node: t.JSXElement): t.JSXElement | undefined {
    if (node.start != null && skipped.has(node.start)) return;
    const children = node.children.flatMap((child): t.JSXElement['children'] => {
      const retained = child.type === 'JSXElement' ? keep(child) : child;
      return retained ? [retained] : [];
    });
    return { ...node, children };
  }
  return items.flatMap((item): SourceItem[] => {
    if (item.kind !== 'jsx') return [item];
    const node = keep(item.node);
    return node ? [{ ...item, node }] : [];
  });
}

type LocatedElement = t.JSXElement & { start: number; end: number };

type ViewData = {
  slot: t.JSXExpressionContainer & { expression: t.Expression };
  faults: Map<number, LocatedElement>;
  paths?: {
    byNode: WeakMap<t.Expression, NodePath<t.Expression>>;
    byPosition: Map<string, NodePath<t.Expression> | null>;
  };
};

export type ViewContext = { readonly [viewData]: ViewData };

function ownsOffset(node: t.Node, offset: number): boolean {
  return node.start != null && node.end != null && node.start <= offset && offset < node.end;
}

function findSlot(items: readonly SourceItem[], offset: number): ViewData['slot'] | undefined {
  const pending = items.flatMap(item => item.kind === 'jsx' ? [item.node] : []);
  let slot: ViewData['slot'] | undefined;
  while (pending.length) {
    const node = pending.pop()!;
    const parentEnd = node.end;
    if (parentEnd == null || !ownsOffset(node, offset)) continue;
    for (const child of node.children) {
      if (t.isJSXElement(child)) pending.push(child);
      else if (t.isJSXExpressionContainer(child) && child.start === offset && child.end != null && child.end <= parentEnd &&
          t.isExpression(child.expression) &&
          // 容器与表达式都必须来自当前原文。
          child.expression.start != null && child.expression.end != null &&
          offset < child.expression.start && child.expression.end < child.end) {
        if (slot) return;
        slot = child as ViewData['slot'];
      }
    }
  }
  return slot;
}

function locatedElement(node: t.Node): node is LocatedElement {
  return t.isJSXElement(node) && node.start != null && node.end != null && node.start < node.end &&
    (node.openingElement.selfClosing || !!node.closingElement);
}

function elementIndex(expression: t.Expression): Map<number, LocatedElement | null> {
  const elements = new Map<number, LocatedElement | null>();
  const { start, end } = expression;
  if (start == null || end == null) return elements;
  t.traverseFast(expression, node => {
    if (locatedElement(node) && start <= node.start && node.end <= end) {
      elements.set(node.start, elements.has(node.start) ? null : node);
    }
  });
  return elements;
}

function findElement(elements: ReadonlyMap<number, LocatedElement | null>, node: t.JSXElement) {
  if (node.start == null || node.end == null) return;
  const original = elements.get(node.start);
  if (original?.end === node.end) return original;
}

function overlaps(left: LocatedElement, right: LocatedElement): boolean {
  return left.start < right.end && right.start < left.end;
}

function rewrite(node: t.Node, edits: ReadonlyMap<t.JSXElement, t.JSXElement | null>, jsxChild = false): t.Node {
  if (t.isJSXElement(node)) {
    const replacement = edits.get(node);
    if (replacement) return replacement;
    if (replacement === null) return jsxChild ? t.jsxExpressionContainer(t.nullLiteral()) : t.nullLiteral();
  }
  let changes: Record<string, unknown> | undefined;
  for (const key of t.VISITOR_KEYS[node.type]) {
    const value: unknown = node[key as keyof t.Node];
    if (Array.isArray(value)) {
      const children = key === 'children' && (t.isJSXElement(node) || t.isJSXFragment(node));
      const next = value.map(child => t.isNode(child) ? rewrite(child, edits, children) : child);
      if (next.some((child, index) => child !== value[index])) (changes ??= {})[key] = next;
    } else if (t.isNode(value)) {
      const next = rewrite(value, edits);
      if (next !== value) (changes ??= {})[key] = next;
    }
  }
  return changes ? { ...node, ...changes } : node;
}

function isolateSlot(slot: ViewData['slot'], edits: ReadonlyMap<t.JSXElement, t.JSXElement | null>): t.JSXElement {
  const expression = rewrite(slot.expression, edits) as t.Expression;
  const content = { ...slot, expression };
  return t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier('Box'), []), t.jsxClosingElement(t.jsxIdentifier('Box')), [content]);
}

function limitError(error: CompileError): never {
  throw new CompileLimitError('compile', error.line, '局部组件错误超过恢复上限', error.column, { code: 'compile.view-recovery-limit' });
}

/** 只复核已失败的动态槽，以编译器确认的不相交原文范围记录可独立编辑的故障。 */
export function collectViewFaults(
  items: readonly SourceItem[], first: CompileError, limit: number,
): { errors: CompileError[]; context?: ViewContext } {
  if (first instanceof CompileLimitError) throw first;
  if (!Number.isSafeInteger(limit) || limit < 1) limitError(first);
  const errors = [first];
  const { viewOffset, viewSite } = first;
  if (viewOffset === undefined || !viewSite) return { errors };
  const slot = findSlot(items, viewOffset);
  if (!slot) return { errors };
  const elements = elementIndex(slot.expression);
  const original = findElement(elements, viewSite.node);
  if (!original) return { errors };

  const faults = new Map([[original.start, original]]);
  const context = { [viewData]: { slot, faults } };
  const edits = new Map<t.JSXElement, null>([[original, null]]);
  const scripts = items.filter(item => item.kind === 'script');
  for (;;) {
    const candidate = isolateSlot(slot, edits);
    try {
      compileItems([...scripts, { kind: 'jsx', node: candidate, line: first.line }], 'view-recovery');
      return { errors, context };
    } catch (error) {
      if (!(error instanceof CompileError) || error instanceof CompileLimitError) throw error;
      if (error.viewOffset !== viewOffset || !error.viewSite) return { errors, context };
      const next = findElement(elements, error.viewSite.node);
      if (!next || [...faults.values()].some(previous => overlaps(previous, next))) return { errors, context };
      if (errors.length >= limit) limitError(error);
      faults.set(next.start, next);
      errors.push(error);
      edits.set(next, null);
    }
  }
}

/** 在真实所在的 JS 表达式中预检一个目标，其余已确认的故障只在预检副本中隐去。 */
export function viewCandidate(context: ViewContext, original: t.JSXElement, replacement: t.JSXElement): t.JSXElement {
  const { slot, faults } = context[viewData];
  const site = findElement(faults, original);
  if (!site) throw new TypeError('该元素不属于动态槽中已定位的故障');
  const edits = new Map<t.JSXElement, t.JSXElement | null>();
  for (const fault of faults.values()) edits.set(fault, fault === site ? replacement : null);
  return isolateSlot(slot, edits);
}

function positionKey(node: t.Expression): string | undefined {
  if (node.start != null && node.end != null) return `${node.type}:${node.start}:${node.end}`;
}

/** 在未经剪裁的原始表达式中查询词法路径，供原绑定复核使用。 */
export function viewReadPath(context: ViewContext, expression: t.Expression): NodePath<t.Expression> | undefined {
  const data = context[viewData];
  if (!data.paths) {
    const byNode = new WeakMap<t.Expression, NodePath<t.Expression>>();
    const byPosition = new Map<string, NodePath<t.Expression> | null>();
    visit(t.file(t.program([t.expressionStatement(data.slot.expression)])), {
      Expression(path) {
        byNode.set(path.node, path);
        const key = positionKey(path.node);
        if (key) byPosition.set(key, byPosition.has(key) ? null : path);
      },
    });
    data.paths = { byNode, byPosition };
  }
  const { byNode, byPosition } = data.paths;
  const key = positionKey(expression);
  return byNode.get(expression) ?? (key ? byPosition.get(key) ?? undefined : undefined);
}
