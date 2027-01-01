import type { JSXElement, JSXExpressionContainer } from '@babel/types';
import type { JsxPreview, JsxPreviewCandidate, SourceItem } from '@iui/parser';
import { componentMetadata, type RepairRecord, type UINode } from '@iui/protocol';
import { CompileError, CompileLimitError } from './diagnostic';
import { createIdentityPlan, type RepairIdentity } from './identity';
import { compileItems, inspectPlan } from './program';
import { maxSkippedElements, omitElements } from './view-recovery';

type SavedPreview = JsxPreview & { excluded: ReadonlySet<number>; rendered: ReadonlySet<string> };
export type CompletedInput = { raw: SourceItem[]; visible: SourceItem[]; reservedChecks: number; repairs: RepairRecord[] | undefined };

// A 没有显式传输块。A 与显式协议均以实际的闭合节点、控件声明和整组约束判断进度。
function previewStructure(items: JsxPreview['items']) {
  const nodes = items.map(item => item.node);
  let complete = false;
  let control = false;
  let group = false;
  for (const node of nodes) {
    if (node.openingElement.selfClosing || node.closingElement) {
      complete = true;
      const { name } = node.openingElement;
      if (name.type === 'JSXIdentifier' && Object.hasOwn(componentMetadata, name.name)) {
        const metadata = componentMetadata[name.name as UINode['type']];
        control ||= !!metadata.control;
        group ||= !!metadata.requiresCompleteChildren;
        if (control && group) break;
      }
    }
    for (const child of node.children) {
      if (child.type === 'JSXElement') nodes.push(child);
      if (child.type === 'JSXExpressionContainer' && child.expression.type !== 'JSXEmptyExpression') complete = true;
    }
  }
  return { complete, control, group };
}

function jsxFaultBlock(item: SourceItem) {
  return item.kind === 'script' && item.fault?.kind === 'jsx' ? item.fault.blockStart : undefined;
}

// 调度只读增长边界。试编译在正式结果的副本上运行，不写入错误登记、修复目标或公开版本。
export class JsxPreviews {
  #previewCheck?: { blockStart: number; end: number; attempts: number; published: number; complete: boolean; control: boolean; group: boolean };
  #shownPreview?: SavedPreview;
  readonly #retainedPreviews = new Map<number, SavedPreview>();

  constructor(
    private readonly answerId: string,
    private readonly options: { recover?: boolean; repairIdentities?: readonly RepairIdentity[] },
    private readonly excluded: ReadonlySet<number>,
  ) {}

  clear() {
    this.#previewCheck = undefined;
    this.#shownPreview = undefined;
    this.#retainedPreviews.clear();
  }

  get hasRetained() { return this.#retainedPreviews.size > 0; }

  mayPublish(checkpoint: JsxPreviewCandidate) {
    const previous = this.#previewCheck;
    if (!previous || previous.blockStart !== checkpoint.blockStart) return true;
    if (checkpoint.end <= previous.end) return false;
    // 先留出四次实际发布。尝试额度单独兜底，限制持续无可用内容时的重复检查。
    return previous.published < 4 && previous.attempts < 16 ||
      checkpoint.control && !previous.control || checkpoint.group && !previous.group ||
      checkpoint.end - previous.end >= Math.max(256, (previous.end - previous.blockStart) / 8);
  }

  select(preview: JsxPreview | undefined): JsxPreview | undefined {
    if (!preview?.items.length) return;
    const previous = this.#previewCheck?.blockStart === preview.blockStart ? this.#previewCheck : undefined;
    if (previous && preview.end <= previous.end) return;
    const { complete, control, group } = previewStructure(preview.items);
    if (!this.mayPublish({ blockStart: preview.blockStart, end: preview.end, control, group })) return;
    this.#previewCheck = { blockStart: preview.blockStart, end: preview.end,
      attempts: (previous?.attempts ?? 0) + 1, published: previous?.published ?? 0, complete, control, group };
    return preview;
  }

  published(blockStart: number, shown?: SavedPreview) {
    if (shown) this.#shownPreview = shown;
    if (this.#previewCheck?.blockStart === blockStart && this.#previewCheck.complete) this.#previewCheck.published++;
  }

  observeSealed(items: SourceItem[]) {
    const shown = this.#shownPreview;
    if (!shown) return;
    if (items.some(item => jsxFaultBlock(item) === shown.blockStart)) {
      this.#retainedPreviews.set(shown.blockStart, shown);
    } else if (!items.some(item => item.kind === 'jsx' && item.blockStart === shown.blockStart)) return;
    this.#shownPreview = undefined;
  }

  compile(completed: CompletedInput, active: JsxPreview | undefined, final: boolean) {
    const retained = [...this.#retainedPreviews.values()];
    const ranges = active ? [...retained, active] : retained;
    const roots = new Set(ranges.flatMap(range => range.items.flatMap(item => item.node.start ?? [])));
    const skipped = new Set([...this.excluded, ...retained.flatMap(range => [...range.excluded])]);
    const waiting = new Set<JSXElement | JSXExpressionContainer>();
    const merge = (items: SourceItem[]) => [...items.flatMap(item => this.#retainedPreviews.get(jsxFaultBlock(item) ?? -1)?.items ?? [item]),
      ...(active?.items ?? [])];
    const visible = merge(completed.visible);
    try {
      const identities = createIdentityPlan(merge(completed.raw), this.options.repairIdentities);
      for (let attempts = 0; attempts <= maxSkippedElements; attempts++) {
        try {
          waiting.clear();
          const program = compileItems(skipped.size ? omitElements(visible, skipped) : visible, this.answerId,
            identities, completed.reservedChecks, waiting, skipped, !final && this.options.recover ? undefined : roots);
          const plan = inspectPlan(program);
          let shown: SavedPreview | undefined;
          if (active) {
            const rootIds = new Set(active.items.map(({ node }) => node.start == null ? undefined : identities.elements.get(node.start)?.nodeId));
            const displayed = plan.root.children?.filter(node => rootIds.has(node.id)) ?? [];
            const rendered = new Set<string>();
            for (const node of displayed) {
              rendered.add(node.id);
              if (node.children) displayed.push(...node.children);
            }
            for (const view of plan.views ?? []) if (rendered.has(view.parentId)) rendered.add(view.id);
            const previous = this.#shownPreview;
            if (previous?.blockStart === active.blockStart && [...previous.rendered].some(id => !rendered.has(id))) return;
            if (rendered.size) {
              const excluded = new Set([...skipped, ...Array.from(waiting).flatMap(node => node.start ?? [])]
                .filter(offset => active.blockStart <= offset && offset < active.end));
              shown = { ...active, excluded, rendered };
            }
          }
          if (plan.root.children?.length || !waiting.size && !skipped.size) return { program, shown };
          return;
        } catch (error) {
          if (!(error instanceof CompileError) || error instanceof CompileLimitError || error.stage === 'input') throw error;
          const offset = error.viewOffset ?? error.element?.start;
          if (offset == null || skipped.has(offset) || !ranges.some(range => range.blockStart <= offset && offset < range.end)) return;
          skipped.add(offset);
        }
      }
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      // 预览失败只让候选退出。正式封口仍按常规预算和诊断处理。
    }
  }
}
