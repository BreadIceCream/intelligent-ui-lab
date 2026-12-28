import { makeModelRecord, SourceCompiler, type CompileResult, type RepairTarget } from '@iui/compiler';
import { applyRepairRecords, maxModelSourceBytes, type ModelRequest, type ProgramSnapshot, type RepairRecord } from '@iui/protocol';
import { isDeepStrictEqual } from 'node:util';
import { mergeRecords, originalDiagnostic, originalRange, preservesProgram } from './overlay';

type Replacement = { id: string; replacement: string | null };

// 主流保留既有程序并继续收取后文。候选试编译直接检查 diagnostic，不能提交挂起的程序。
function streamUpdate(result: CompileResult): CompileResult {
  if (!result.suspended) return result;
  return result.diagnostics ? { diagnostics: result.diagnostics } : {};
}

/** 单条回答的三份数据独立保存：上游原文、获准的替换、当前编译器。 */
export class RepairSession {
  #compiler: SourceCompiler;
  #records: RepairRecord[] = [];
  readonly #attempted = new Set<string>();
  #raw = '';
  #final = false;

  constructor(private readonly request: ModelRequest) {
    this.#compiler = this.fresh();
  }

  private fresh() {
    return new SourceCompiler(this.request.answerId, { protocol: this.request.protocol, recover: true });
  }

  get length() { return this.#raw.length; }
  get incomplete() { return this.#compiler.hasUnresolvedErrors; }

  markdownDelta(cursor?: Parameters<SourceCompiler['markdownDelta']>[0]) {
    return this.#compiler.markdownDelta(cursor);
  }

  targets(limit: number) {
    if (!this.incomplete || !Number.isSafeInteger(limit) || limit <= 0) return [];
    const selected: RepairTarget[] = [];
    for (const target of this.#compiler.repairTargets(this.#final)) {
      const range = originalRange(this.#raw, this.#records, target);
      if (!range) continue;
      const key = `${range.start}:${range.end}`;
      if (this.#attempted.has(key)) continue;
      this.#attempted.add(key);
      selected.push(target);
      if (selected.length === limit) break;
    }
    return selected;
  }

  compile(raw: string, final = false): CompileResult {
    this.#raw = raw;
    this.#final = final;
    if (!this.#records.length) return streamUpdate(this.#compiler.replace(raw, final));
    try {
      if (Buffer.byteLength(raw) > maxModelSourceBytes) throw new RangeError();
      const effective = applyRepairRecords(raw, this.#records);
      const result = streamUpdate(this.#compiler.replace(effective, final));
      const original = (d: NonNullable<CompileResult['diagnostic']>) => originalDiagnostic(raw, this.#records, d);
      if (result.diagnostic) result.diagnostic = original(result.diagnostic);
      if (result.diagnostics) result.diagnostics = result.diagnostics.map(original);
      if (result.snapshot) result.repairs = mergeRecords(raw, this.#records, result.repairs ?? []);
      return result;
    } catch {
      return { diagnostic: { stage: 'input', line: 1, message: '修复后原文超限' } };
    }
  }

  /** 在最新完整前缀上试编译。流只追加，旧目标必须仍然存在且上下文完全匹配。 */
  accept(targets: readonly RepairTarget[], repairs: Replacement[], latest?: ProgramSnapshot) {
    // 收尾时可能出现排在本批前面的缺名目标。预算只限制请求，不应把在途目标挤出复核列表。
    const current = this.#compiler.repairTargets(this.#final);
    const candidates: RepairRecord[] = [];
    for (const sent of targets) {
      const replacement = repairs.find(item => item.id === sent.input.id)?.replacement;
      if (!replacement) continue;
      const target = current.find(t => isDeepStrictEqual(t.input, sent.input));
      if (!target) continue;
      try {
        const record = makeModelRecord(target, replacement, this.request.protocol);
        if (!record) continue;
        // 同一批目标都按请求时的前缀定位，统一映回上游原文后再组合。
        const range = originalRange(this.#raw, this.#records, record);
        if (range) candidates.push({ ...record, ...range });
      } catch {
        // 即使候选无法解析或映回原文，也保留其他目标的校验机会。
      }
    }

    const records = [...this.#records];
    let selected: { compiler: SourceCompiler; result: CompileResult } | undefined;
    let remaining = this.#compiler.unresolvedCount;
    const suspendedStates = this.#compiler.suspendedStates;
    const tryEdits = (additions: RepairRecord[]) => {
      try {
        const edits = [...records, ...additions].sort((a, b) => a.start - b.start);
        const effective = applyRepairRecords(this.#raw, edits);
        const compiler = this.fresh();
        const result = compiler.replace(effective, this.#final);
        if (result.diagnostic || !result.snapshot || compiler.unresolvedCount >= remaining ||
            !preservesProgram(selected?.result.snapshot ?? latest, result.snapshot, suspendedStates)) return;
        result.repairs = mergeRecords(this.#raw, edits, result.repairs ?? []);
        // 已按原文报告过的错误不用重报，挂起期间才首次检查到的界面错误不能丢失。
        if (suspendedStates && result.diagnostics) {
          result.diagnostics = result.diagnostics.map(d => originalDiagnostic(this.#raw, edits, d));
        } else delete result.diagnostics;
        records.push(...additions);
        remaining = compiler.unresolvedCount;
        selected = { compiler, result };
      } catch {
        // 不可信候选不能中断主流，独立的合法修改仍可试编译。
      }
    };
    // 同一调用可能依赖多个缺失值，逐个修复仍会阻塞。此时先验证整批候选。
    if (suspendedStates && candidates.length > 1) tryEdits(candidates);
    if (!selected) for (const record of candidates) tryEdits([record]);
    if (!selected) return;
    const count = records.length - this.#records.length;
    this.#compiler = selected.compiler;
    this.#records = records.sort((a, b) => a.start - b.start);
    return { result: selected.result, count };
  }
}
