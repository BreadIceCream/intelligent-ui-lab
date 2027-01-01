import { isDeepStrictEqual } from 'node:util';
import type { JSXElement, JSXExpressionContainer } from '@babel/types';
import { BlockSourceParser, SourceError, SourceProtocolError, validateBlockProtocol, type JsxPreview, type MarkdownCursor, type SourceItem } from '@iui/parser';
import { applyRepairRecords, modelProtocols, type ModelProtocol, type ProgramSnapshot, type RepairRecord } from '@iui/protocol';
import { repairAttributes } from './attributes-recovery';
import { repairScope } from './repair-scope';
import { collectViewFaults, maxSkippedElements, omitElements } from './view-recovery';
import { JsxPreviews, type CompletedInput } from './jsx-previews';
import { isolateDependencies, type DependencyIssue, type DependencyUnit } from './dependencies';
export type { DependencyIssue } from './dependencies';
import { createIdentityPlan, type RepairIdentity } from './identity';
export type { RepairIdentity } from './identity';
import { CompileError, CompileLimitError, DeclarationConflictError, UnresolvedReferenceError, type CompileDiagnostic } from './diagnostic';
import { checkSourceSize, compileItems, inspectPlan, parse, versionProgram } from './program';
import { findRepairTargets, findUnitTargets, type RepairSkip, type RepairTarget, type UnitFault } from './repair-targets';

export { CompileError, type CompileDiagnostic } from './diagnostic';
export { safeDiagnosticMessage } from './diagnostic-message';
export { nativeGlobals } from './native-policy';
export { inspectPlan } from './program';
export { makeModelRecord, reviewUnitRepair, type RepairTarget, type RepairTargetInput } from './repair-targets';
export { isReferenceLiteral } from './reference-edits';

function translateSourceError(error: unknown): never {
  if (error instanceof SourceError) {
    throw new CompileError(error instanceof SourceProtocolError ? 'protocol' : 'parse', error.line, error.message, error.column,
      error.code && { code: error.code });
  }
  throw error;
}

function readBlocks(parser: BlockSourceParser, source: string, final: boolean): SourceItem[] {
  try {
    return parser.read(source, final);
  } catch (error) {
    return translateSourceError(error);
  }
}

function requireProtocol(protocol: unknown): void {
  if (!modelProtocols.some(candidate => candidate === protocol)) {
    throw new CompileError('protocol', 1, '需要明确指定 cfg、legacy 或 json 协议', undefined, { code: 'protocol.missing' });
  }
}

export function validateSourceProtocol(source: string, protocol: ModelProtocol): void {
  requireProtocol(protocol);
  if (protocol === 'legacy') return;
  try {
    validateBlockProtocol(source, protocol);
  } catch (error) {
    translateSourceError(error);
  }
}

export function compileSource(source: string, answerId: string, protocol: ModelProtocol): ProgramSnapshot {
  requireProtocol(protocol);
  checkSourceSize(source);
  const items = protocol === 'legacy' ? parse(source, true) : readBlocks(new BlockSourceParser(protocol), source, true);
  return compileItems(items, answerId);
}

export type CompileResult = {
  repairs?: RepairRecord[];
  snapshot?: ProgramSnapshot;
  diagnostic?: CompileDiagnostic;
  /** 本次程序仍须拒绝。只有经审计的缺名裁剪冲突允许流会话保留原文、等待修复。 */
  suspended?: true;
  /** 同一程序跨块重声明。此次编译失败，流可以停止发布并继续接收原文。 */
  declarationConflict?: { start: number; end: number };
  /** 只返回本次新增的局部诊断。 */
  diagnostics?: CompileDiagnostic[];
};

function describe(error: CompileDiagnostic): CompileDiagnostic {
  const { stage, line, column, message, reason } = error;
  const diagnostic = { stage, line, message, ...(column === undefined ? {} : { column }) };
  // 分类用于生成安全提示，诊断的序列化字段继续只包含位置和文案。
  if (reason) Object.defineProperty(diagnostic, 'reason', { value: reason });
  return diagnostic;
}

// 旧协议仍需分析未闭合的尾部。对只追加的原文，同一范围内的已消费内容保持不变。
function sameLegacyItems(previous: SourceItem[], current: SourceItem[]): boolean {
  return previous.length === current.length && previous.every((item, index) => {
    const next = current[index];
    if (item.line !== next.line) return false;
    if (item.kind === 'script') return next.kind === 'script'; // 脚本只在结束围栏确认后出现。
    if (item.kind === 'markdown') {
      return next.kind === 'markdown' && item.content === next.content && item.maskedLiveFence === next.maskedLiveFence;
    }
    return next.kind === 'jsx' && item.node.start === next.node.start && item.node.end === next.node.end &&
      !!item.node.closingElement === !!next.node.closingElement;
  });
}

type ViewFailure = { kind: 'boundary' } | { kind: 'located'; fault: UnitFault };

type RepairPlan = {
  final: boolean;
  targets: RepairTarget[];
  skipped: RepairSkip[];
};

export class SourceCompiler {
  #source = '';
  #version = 0;
  #lastPublished?: ProgramSnapshot;
  #blockParser?: BlockSourceParser;
  #lastCompiledBlockCount?: number;
  #lastLegacyItems?: SourceItem[];
  #legacyFormalItems?: SourceItem[];
  #legacyRepairs?: RepairRecord[];
  readonly #legacyPreviewDiagnostics = new Set<string>();
  #completed?: CompletedInput;
  readonly #previews: JsxPreviews;

  readonly #protocol: ModelProtocol;
  readonly #skipped = new Set<number>();
  // 渲染一次隔离整个表达式，修复与进度按其中不相交的源码站点计算。
  readonly #viewSites = new Map<number, ViewFailure>();
  #lastFenceHint?: number;
  #issues: DependencyIssue[] = [];
  #dependencyUnits: DependencyUnit[] = [];
  #suspendedStates?: ProgramSnapshot['states'];
  #repairItems: SourceItem[] = [];
  #plan?: RepairPlan;
  #originalItems: SourceItem[] = [];

  /** 挂起期间原文中已经过权限审计的声明初值。无需从客户端回传交互状态。 */
  get suspendedStates(): Readonly<ProgramSnapshot['states']> | undefined {
    return this.#suspendedStates;
  }

  get issues(): readonly DependencyIssue[] {
    return this.#issues;
  }

  get dependencyUnits(): readonly DependencyUnit[] {
    return this.#dependencyUnits;
  }

  get hasUnresolvedErrors(): boolean {
    return this.unresolvedCount > 0;
  }

  get unresolvedCount(): number {
    return this.#viewSites.size + this.#issues.length;
  }

  /** 每个原始 JSX 元素的起点单独标识故障。返回位置，不向会话暴露语法树。 */
  get viewFaultOffsets(): Iterable<number> {
    return this.#viewSites.keys();
  }

  constructor(private readonly answerId: string, private readonly options: {
    recover?: boolean; protocol: ModelProtocol; repairIdentities?: readonly RepairIdentity[];
  }) {
    requireProtocol(options?.protocol);
    this.#previews = new JsxPreviews(answerId, options, this.#skipped);
    this.#protocol = options.protocol;
  }

  get source(): string {
    return this.#source;
  }

  markdownDelta(cursor?: MarkdownCursor) {
    return this.#blockParser?.markdownDelta(cursor);
  }

  /** 仅在编译输入发生结构变化或进入收尾阶段时重新确定授权。 */
  repairPlan(final: boolean): Readonly<RepairPlan> {
    if (this.#plan?.final === final) return this.#plan;
    const skipped: RepairSkip[] = [];
    if (!this.options.recover || !this.hasUnresolvedErrors || !this.#repairItems.length) {
      return this.#plan = { final, targets: [], skipped };
    }
    const scope = repairScope(this.#originalItems, this.#issues);
    const faults: UnitFault[] = [];
    for (const [start, site] of this.#viewSites) {
      if (site.kind === 'located' && !scope.awaitsDeclaration(site.fault)) faults.push(site.fault);
      if (site.kind === 'boundary') skipped.push({ start, end: start + 1, reason: 'no-safe-edit', blocker: 'boundary' });
    }
    const staticElements = faults.filter(fault => !fault.locals).map(fault => fault.node);
    // 精确目标只缩小授权，不判定整个根因是否可修。每个其余根因都要经过同一单元策略。
    const targets = findRepairTargets(this.#repairItems, this.#issues, staticElements, this.#source, this.#protocol,
      final, entry => skipped.push(entry));
    const units = findUnitTargets(this.#originalItems, this.#issues, faults, this.#source, this.#protocol,
      final, targets, skipped, this.#repairItems, scope);
    targets.push(...units);
    targets.sort((a, b) => a.start - b.start);
    return this.#plan = { final, targets, skipped };
  }

  repairTargets(final: boolean): RepairTarget[] {
    return this.repairPlan(final).targets;
  }

  append(text: string): CompileResult {
    if (text === '') return {};
    return this.replace(this.#source + text);
  }

  finish(): CompileResult {
    return this.replace(this.#source, true);
  }

  #display(result: CompileResult, formal: ProgramSnapshot | undefined, active: JsxPreview | undefined, final: boolean) {
    const completed = this.#completed;
    const retained = this.#previews.hasRetained;
    if (!completed || (!active && !retained)) return this.#publish(result, formal);
    let draft = this.#previews.compile(completed, active, final);
    // 超限的临时候选不能盖过之前已经公开的可用内容。
    if (!draft && retained && active) draft = this.#previews.compile(completed, undefined, final);
    if (!draft) return retained ? result : this.#publish(result, formal);
    const published = this.#publish(result, draft.program);
    if (published.snapshot) {
      if (completed.repairs?.length) published.repairs ??= completed.repairs;
      if (draft.shown) this.#previews.published(draft.shown.blockStart, draft.shown);
    }
    return published;
  }

  #publish(result: CompileResult, program?: ProgramSnapshot): CompileResult {
    if (!program) return result;
    const detached = structuredClone(program);
    if (isDeepStrictEqual(detached, this.#lastPublished)) return result;
    this.#lastPublished = detached;
    return { ...result, snapshot: versionProgram(program, ++this.#version) };
  }

  replace(fullText: string, final = false): CompileResult {
    const result: CompileResult = {};
    try {
      checkSourceSize(fullText);
      if (!fullText.startsWith(this.#source)) {
        this.#skipped.clear();
        this.#viewSites.clear();
        this.#issues = [];
        this.#dependencyUnits = [];
        this.#plan = undefined;
        this.#suspendedStates = undefined;
        this.#repairItems = [];
        this.#originalItems = [];
        this.#lastFenceHint = undefined;
        this.#blockParser = undefined;
        this.#lastCompiledBlockCount = undefined;
        this.#lastLegacyItems = undefined;
        this.#legacyFormalItems = undefined;
        this.#legacyRepairs = undefined;
        this.#legacyPreviewDiagnostics.clear();
        this.#completed = undefined;
        this.#previews.clear();
      }
      this.#source = fullText;
      const protocol = this.#protocol;
      let items = protocol === 'legacy' ? parse(fullText, final, this.options.recover)
        : readBlocks(this.#blockParser ??= new BlockSourceParser(protocol, this.options.recover), fullText, final);
      const legacyItems = protocol === 'legacy' && !final ? items : undefined;
      if (legacyItems && this.#lastLegacyItems && sameLegacyItems(this.#lastLegacyItems, legacyItems)) return {};
      const legacyOpen = legacyItems?.filter((item): item is JsxPreview['items'][number] => item.kind === 'jsx' && item.blockStart === undefined);
      const legacyRoots = new Set(legacyOpen?.flatMap(item => item.node.start ?? []));
      const legacyPreviewStart = legacyRoots.size ? Math.min(...legacyRoots) : undefined;
      const completedLegacy = (item: SourceItem) => legacyPreviewStart === undefined || item.kind !== 'jsx' || item.blockStart !== undefined;
      const legacyFormal = legacyItems?.filter(completedLegacy);
      if (legacyOpen && legacyPreviewStart !== undefined && legacyFormal) {
        const end = Math.max(...legacyOpen.map(item => item.node.end ?? legacyPreviewStart));
        const checkpoint = this.#previews.select({ blockStart: legacyPreviewStart, end, items: legacyOpen });
        if (!checkpoint && this.#legacyFormalItems && sameLegacyItems(this.#legacyFormalItems, legacyFormal)) {
          return this.#legacyRepairs?.length ? { repairs: this.#legacyRepairs } : result;
        }
      }
      this.#lastLegacyItems = undefined;
      const blockCount = this.#blockParser && items.length;
      if (this.#blockParser) this.#previews.observeSealed(items);
      const active = !final && this.#blockParser
        ? this.#previews.select(this.#blockParser.previewJsx(checkpoint => this.#previews.mayPublish(checkpoint))) : undefined;
      if (!final && blockCount !== undefined && blockCount === this.#lastCompiledBlockCount) {
        return active ? this.#display(result, undefined, active, final) : result;
      }
      const raw = this.#blockParser ? [...items] : items;
      // Reserve identities before filtering. Keep both the raw stream and parser cache immutable.
      const identities = this.options.recover || legacyRoots.size
        ? createIdentityPlan(items, this.options.repairIdentities) : undefined;
      let reservedChecks = 0;
      if (this.options.recover) {
        const repaired = repairAttributes(items, fullText, protocol);
        // 脚本与组件修复共用原文坐标及同一预算，不能按修复阶段的顺序拼接。
        for (const item of repaired.items) {
          if (item.kind === 'script' && item.repair) repaired.repairs.push(item.repair);
        }
        if (repaired.repairs.length) {
          repaired.repairs.sort((a, b) => a.start - b.start);
          try { applyRepairRecords(fullText, repaired.repairs); }
          catch { throw new CompileLimitError('compile', 1, '修复记录或有效源码超过限制'); }
        }
        const isolated = isolateDependencies(repaired.items, fullText, protocol);
        items = isolated.items;
        this.#originalItems = repaired.items.filter(completedLegacy);
        this.#repairItems = (isolated.conflict ? repaired.items : items).filter(completedLegacy);
        this.#plan = undefined;
        reservedChecks = isolated.discardedChecks;
        const seen = new Set(this.#issues.map(issue => issue.key));
        this.#issues = isolated.issues;
        this.#dependencyUnits = isolated.units;
        if (this.#issues.length > 64) {
          throw new CompileLimitError('compile', 1, '局部脚本错误超过恢复上限', undefined, { code: 'compile.script-recovery-limit' });
        }
        for (const issue of this.#issues) {
          if (seen.has(issue.key) || issue.kind === 'blocked') continue;
          const syntax = issue.kind === 'syntax';
          (result.diagnostics ??= []).push(describe({
            stage: syntax ? 'parse' : 'compile', line: issue.line, column: issue.column,
            message: syntax ? '完整代码块语法无效，已隔离'
              : isolated.conflict ? '计算引用了未声明的值，已暂停发布相关内容' : '计算引用了未声明的值，已隔离',
            reason: { code: syntax ? 'parse.isolated' : isolated.conflict ? 'compile.suspended-reference' : 'compile.isolated-reference' },
          }));
        }
        if (isolated.conflict) {
          const diagnostic = describe(isolated.conflict.error);
          if (!this.#suspendedStates) (result.diagnostics ??= []).push(diagnostic);
          this.#suspendedStates = isolated.conflict.states;
          this.#completed = undefined;
          this.#lastCompiledBlockCount = blockCount;
          this.#lastLegacyItems = legacyItems;
          return { ...result, diagnostic, suspended: true };
        }
        this.#suspendedStates = undefined;
        if (repaired.repairs.length) result.repairs = repaired.repairs;
      }
      const skipped = legacyRoots.size ? new Set(this.#skipped) : this.#skipped;
      if (skipped.size) items = omitElements(items, skipped);
      if (!final && items.length === 0 && this.#version === 0) {
        this.#lastCompiledBlockCount = blockCount;
        this.#completed = this.#blockParser && { raw, visible: [], reservedChecks, repairs: result.repairs };
        return this.#display(result, undefined, active, final);
      }

      let program: ProgramSnapshot;
      const waiting = !final && (this.options.recover || legacyRoots.size) ? new Set<JSXElement | JSXExpressionContainer>() : undefined;
      for (;;) {
        try {
          // 重新构造完整草案，失败节点已经登记的输出、动作、ID 不得进入下一次尝试。
          waiting?.clear();
          program = compileItems(items, this.answerId, identities, reservedChecks, waiting, skipped,
            this.options.recover ? undefined : legacyRoots);
          break;
        } catch (error) {
          if (!this.options.recover || !(error instanceof CompileError) ||
              error instanceof CompileLimitError || error.stage === 'input') throw error;
          const offset = error.viewOffset ?? error.element?.start;
          if (offset == null || skipped.has(offset)) throw error;
          const temporary = legacyPreviewStart !== undefined && offset >= legacyPreviewStart;
          const attempted = Math.max(this.#viewSites.size, skipped.size);
          if (attempted >= maxSkippedElements) {
            throw new CompileLimitError('compile', error.line, '局部组件错误超过恢复上限', error.column,
              { code: 'compile.view-recovery-limit' });
          }
          skipped.add(offset);
          if (!temporary) this.#skipped.add(offset);
          if (error instanceof UnresolvedReferenceError) {
            let fence: number | undefined;
            for (const item of items) {
              if (item.kind === 'markdown' && item.maskedLiveFence && item.maskedLiveFence < error.line) {
                fence = item.maskedLiveFence;
              }
            }
            if (fence && fence !== this.#lastFenceHint) {
              this.#lastFenceHint = fence;
              (result.diagnostics ??= []).push(describe({
                stage: 'compile', line: fence, message: '普通代码围栏内的 js live 不会执行，请检查围栏配对',
                reason: { code: 'compile.masked-fence' },
              }));
            }
          }
          const { errors, context } = collectViewFaults(items, error, maxSkippedElements - attempted);
          for (const issue of errors) {
            const diagnostic = describe(issue);
            const key = JSON.stringify(diagnostic);
            if (!this.#legacyPreviewDiagnostics.has(key)) (result.diagnostics ??= []).push(diagnostic);
            if (temporary) {
              // 保留 A 已有的即时诊断和本地属性修复，模型授权等真实闭合后再审。
              this.#legacyPreviewDiagnostics.add(key);
              continue;
            }
            const site = issue.viewOffset !== undefined ? issue.viewSite : issue.element && { node: issue.element, locals: undefined };
            const start = site?.node.start ?? offset;
            if (!site) this.#viewSites.set(start, { kind: 'boundary' });
            else this.#viewSites.set(start, { kind: 'located', fault: { ...site, diagnostic, view: context } });
          }
          items = omitElements(items, skipped);
        }
      }
      this.#lastCompiledBlockCount = blockCount;
      if (!legacyRoots.size) this.#legacyPreviewDiagnostics.clear();
      if (legacyItems && !this.hasUnresolvedErrors && !result.repairs?.length) this.#lastLegacyItems = legacyItems;
      this.#legacyFormalItems = legacyFormal;
      this.#legacyRepairs = legacyItems ? result.repairs : undefined;
      this.#completed = this.#blockParser && { raw, visible: [...items], reservedChecks, repairs: result.repairs };
      const failed = this.hasUnresolvedErrors || waiting?.size || skipped.size > this.#skipped.size;
      const formal = failed && !inspectPlan(program).root.children?.length ? undefined : program;
      const published = this.#display(result, formal, active, final);
      if (published.snapshot && legacyPreviewStart !== undefined) this.#previews.published(legacyPreviewStart);
      return published;
    } catch (error) {
      if (error instanceof CompileError) {
        this.#plan = undefined;
        this.#repairItems = [];
        this.#completed = undefined;
        if (this.options.recover && error instanceof DeclarationConflictError) {
          result.declarationConflict = { start: error.start, end: error.end };
        }
        return { ...result, diagnostic: describe(error) };
      }
      throw error;
    }
  }
}
