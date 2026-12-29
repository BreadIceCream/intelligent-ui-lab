import { isDeepStrictEqual } from 'node:util';
import type { JSXElement, JSXExpressionContainer } from '@babel/types';
import { BlockSourceParser, SourceError, SourceProtocolError, validateBlockProtocol, type MarkdownCursor, type SourceItem } from '@iui/parser';
import { applyRepairRecords, modelProtocols, type ModelProtocol, type ProgramSnapshot, type RepairRecord } from '@iui/protocol';
import { repairAttributes } from './attributes-recovery';
import { isolateDependencies, type DependencyIssue } from './dependencies';
export type { DependencyIssue } from './dependencies';
import { createIdentityPlan, type RepairIdentity } from './identity';
export type { RepairIdentity } from './identity';
import { CompileError, CompileLimitError, DeclarationConflictError, UnresolvedReferenceError, type CompileDiagnostic } from './diagnostic';
import { checkSourceSize, compileItems, parse } from './program';
import { findRepairTargets, findUnitTargets, type RepairSkip, type RepairTarget, type UnitFault } from './repair-targets';

export { CompileError, type CompileDiagnostic } from './diagnostic';
export { nativeGlobals } from './native-policy';
export { makeModelRecord, reviewUnitRepair, type RepairTarget, type RepairTargetInput } from './repair-targets';

function translateSourceError(error: unknown): never {
  if (error instanceof SourceError) {
    throw new CompileError(error instanceof SourceProtocolError ? 'protocol' : 'parse', error.line, error.message, error.column);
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
    throw new CompileError('protocol', 1, '需要明确指定 cfg、legacy 或 json 协议');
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

function describe(error: CompileError): CompileDiagnostic {
  const { stage, line, column, message } = error;
  return { stage, line, message, ...(column === undefined ? {} : { column }) };
}

// 按原文偏移裁剪并保留共享 AST，后续追加时仍可复用完整块。
function omitElements(items: SourceItem[], skipped: ReadonlySet<number>) {
  function keep(node: JSXElement): JSXElement | undefined {
    if (node.start != null && skipped.has(node.start)) return;
    const children = node.children.flatMap((child): JSXElement['children'] => {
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

const maxSkippedElements = 16;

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

  readonly #protocol: ModelProtocol;
  readonly #skipped = new Set<number>();
  readonly #blockedViews = new Set<number>();
  #lastFenceHint?: number;
  #issues: DependencyIssue[] = [];
  #suspendedStates?: ProgramSnapshot['states'];
  #repairItems: SourceItem[] = [];
  #plan?: RepairPlan;
  readonly #componentFaults = new Map<number, JSXElement>();
  readonly #unitFaults = new Map<number, UnitFault>();
  #originalItems: SourceItem[] = [];

  /** 挂起期间原文中已经过权限审计的声明初值。无需从客户端回传交互状态。 */
  get suspendedStates(): Readonly<ProgramSnapshot['states']> | undefined {
    return this.#suspendedStates;
  }

  get issues(): readonly DependencyIssue[] {
    return this.#issues;
  }

  get hasUnresolvedErrors(): boolean {
    return this.unresolvedCount > 0;
  }

  get unresolvedCount(): number {
    return this.#skipped.size + this.#issues.length;
  }

  constructor(private readonly answerId: string, private readonly options: {
    recover?: boolean; protocol: ModelProtocol; repairIdentities?: readonly RepairIdentity[];
  }) {
    requireProtocol(options?.protocol);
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
    const targets = this.options.recover && this.hasUnresolvedErrors && this.#repairItems.length
      ? findRepairTargets(this.#repairItems, this.#issues, this.#componentFaults.values(),
        this.#source, this.#protocol, final, entry => skipped.push(entry)) : [];
    // 保留精确目标的窄权限。仅将尚无修法且边界完整的单元提供给通用复核。
    if (this.#repairItems.length && (this.#issues.length || this.#unitFaults.size)) {
      const units = findUnitTargets(this.#originalItems, this.#issues, this.#unitFaults.values(),
        this.#source, this.#protocol, final, targets, skipped);
      if (units.length) {
        for (let i = skipped.length - 1; i >= 0; i--) {
          const item = skipped[i];
          if (item.reason === 'no-safe-edit' && units.some(u => u.start <= item.start && item.end <= u.end)) skipped.splice(i, 1);
        }
        targets.push(...units);
        targets.sort((a, b) => a.start - b.start);
      }
    }
    for (const start of this.#skipped) {
      if (this.#blockedViews.has(start)) continue;
      if (!targets.some(t => t.jsxOffset === start) && !skipped.some(s => s.start === start)) {
        skipped.push({ start, end: start + 1, reason: 'no-safe-edit' });
      }
    }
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

  replace(fullText: string, final = false): CompileResult {
    const result: CompileResult = {};
    try {
      checkSourceSize(fullText);
      if (!fullText.startsWith(this.#source)) {
        this.#skipped.clear();
        this.#blockedViews.clear();
        this.#issues = [];
        this.#plan = undefined;
        this.#suspendedStates = undefined;
        this.#repairItems = [];
        this.#componentFaults.clear();
        this.#unitFaults.clear();
        this.#originalItems = [];
        this.#lastFenceHint = undefined;
        this.#blockParser = undefined;
        this.#lastCompiledBlockCount = undefined;
        this.#lastLegacyItems = undefined;
      }
      this.#source = fullText;
      const protocol = this.#protocol;
      let items = protocol === 'legacy' ? parse(fullText, final, this.options.recover)
        : readBlocks(this.#blockParser ??= new BlockSourceParser(protocol, this.options.recover), fullText, final);
      const legacyItems = protocol === 'legacy' && !final ? items : undefined;
      if (legacyItems && this.#lastLegacyItems && sameLegacyItems(this.#lastLegacyItems, legacyItems)) return {};
      this.#lastLegacyItems = undefined;
      const blockCount = this.#blockParser && items.length;
      if (!final && blockCount !== undefined && blockCount === this.#lastCompiledBlockCount) return {};
      // Reserve identities before filtering. Keep both the raw stream and parser cache immutable.
      const identities = this.options.recover ? createIdentityPlan(items, this.options.repairIdentities) : undefined;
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
        this.#originalItems = repaired.items;
        this.#repairItems = isolated.conflict ? repaired.items : items;
        this.#plan = undefined;
        reservedChecks = isolated.discardedChecks;
        const seen = new Set(this.#issues.map(issue => issue.key));
        this.#issues = isolated.issues;
        if (this.#issues.length > 64) throw new CompileLimitError('compile', 1, '局部脚本错误超过恢复上限');
        for (const issue of this.#issues) {
          if (seen.has(issue.key) || issue.kind === 'blocked') continue;
          const syntax = issue.kind === 'syntax';
          (result.diagnostics ??= []).push({
            stage: syntax ? 'parse' : 'compile', line: issue.line, column: issue.column,
            message: syntax ? '完整代码块语法无效，已隔离'
              : isolated.conflict ? '计算引用了未声明的值，已暂停发布相关内容' : '计算引用了未声明的值，已隔离',
          });
        }
        if (isolated.conflict) {
          const diagnostic = describe(isolated.conflict.error);
          if (!this.#suspendedStates) (result.diagnostics ??= []).push(diagnostic);
          this.#suspendedStates = isolated.conflict.states;
          this.#lastCompiledBlockCount = blockCount;
          this.#lastLegacyItems = legacyItems;
          return { ...result, diagnostic, suspended: true };
        }
        this.#suspendedStates = undefined;
        if (repaired.repairs.length) result.repairs = repaired.repairs;
      }
      if (this.#skipped.size) items = omitElements(items, this.#skipped);
      if (!final && items.length === 0 && this.#version === 0) {
        this.#lastCompiledBlockCount = blockCount;
        return result;
      }

      let program: ProgramSnapshot;
      const waiting = !final && this.options.recover ? new Set<JSXElement | JSXExpressionContainer>() : undefined;
      for (;;) {
        try {
          // 重新构造完整草案，失败节点已经登记的输出、动作、ID 不得进入下一次尝试。
          waiting?.clear();
          program = compileItems(items, this.answerId, identities, reservedChecks, waiting, this.#skipped);
          break;
        } catch (error) {
          if (!this.options.recover || !(error instanceof CompileError) ||
              error instanceof CompileLimitError || error.stage === 'input') throw error;
          const offset = error.viewOffset ?? error.element?.start;
          if (offset == null || this.#skipped.has(offset)) throw error;
          if (this.#skipped.size >= maxSkippedElements) {
            throw new CompileLimitError('compile', error.line, '局部组件错误超过恢复上限', error.column);
          }
          this.#skipped.add(offset);
          if (error.viewOffset === undefined && error.stage === 'validate' && error.element) {
            this.#componentFaults.set(offset, error.element);
          }
          if (error instanceof UnresolvedReferenceError) {
            if (this.#issues.some(issue => issue.provides.includes(error.reference))) {
              this.#blockedViews.add(offset);
            }
            let fence: number | undefined;
            for (const item of items) {
              if (item.kind === 'markdown' && item.maskedLiveFence && item.maskedLiveFence < error.line) {
                fence = item.maskedLiveFence;
              }
            }
            if (fence && fence !== this.#lastFenceHint) {
              this.#lastFenceHint = fence;
              (result.diagnostics ??= []).push({
                stage: 'compile', line: fence, message: '普通代码围栏内的 js live 不会执行，请检查围栏配对',
              });
            }
          }
          if (error.viewOffset === undefined && error.element && !this.#blockedViews.has(offset)) {
            this.#unitFaults.set(offset, { node: error.element, diagnostic: describe(error), attribute: error.attribute });
          }
          (result.diagnostics ??= []).push(describe(error));
          items = omitElements(items, this.#skipped);
        }
      }
      this.#lastCompiledBlockCount = blockCount;
      if (legacyItems && !this.hasUnresolvedErrors && !result.repairs?.length) this.#lastLegacyItems = legacyItems;
      if ((this.hasUnresolvedErrors || waiting?.size) && !program.root.children?.length) return result;
      if (isDeepStrictEqual(program, this.#lastPublished)) return result;

      this.#lastPublished = structuredClone(program);
      return { ...result, snapshot: { ...program, version: ++this.#version } };
    } catch (error) {
      if (error instanceof CompileError) {
        this.#plan = undefined;
        this.#repairItems = [];
        if (this.options.recover && error instanceof DeclarationConflictError) {
          result.declarationConflict = { start: error.start, end: error.end };
        }
        return { ...result, diagnostic: describe(error) };
      }
      throw error;
    }
  }
}
