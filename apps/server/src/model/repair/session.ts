import { makeModelRecord, SourceCompiler, type CompileResult, type RepairTarget } from '@iui/compiler';
import { applyRepairRecords, maxModelSourceBytes, type ModelRequest, type ProgramSnapshot, type RepairRecord } from '@iui/protocol';
import { isDeepStrictEqual } from 'node:util';
import { mergeRecords, originalDiagnostic, preservesProgram } from './overlay';

type Replacement = { id: string; replacement: string | null };

/** 单条回答的三份数据独立保存：上游原文、获准的替换、当前编译器。 */
export class RepairSession {
  #compiler: SourceCompiler;
  #records: RepairRecord[] = [];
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

  targets(limit: number) {
    if (!this.incomplete || this.#records.length) return [];
    return this.#compiler.repairTargets(this.#final).slice(0, limit);
  }

  compile(raw: string, final = false): CompileResult {
    this.#raw = raw;
    this.#final = final;
    if (!this.#records.length) return this.#compiler.replace(raw, final);
    try {
      if (Buffer.byteLength(raw) > maxModelSourceBytes) throw new RangeError();
      const effective = applyRepairRecords(raw, this.#records);
      const result = this.#compiler.replace(effective, final);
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
    const records: RepairRecord[] = [];
    let selected: { compiler: SourceCompiler; result: CompileResult } | undefined;
    let remaining = this.#compiler.unresolvedCount;
    for (const target of targets) {
      const replacement = repairs.find(item => item.id === target.input.id)?.replacement;
      if (!replacement || !current.some(t => isDeepStrictEqual(t.input, target.input))) continue;
      try {
        const record = makeModelRecord(target, replacement, this.request.protocol);
        if (!record) continue;
        const edits = [...records, record].sort((a, b) => a.start - b.start);
        const effective = applyRepairRecords(this.#raw, edits);
        const compiler = this.fresh();
        const result = compiler.replace(effective, this.#final);
        if (result.diagnostic || !result.snapshot || compiler.unresolvedCount >= remaining ||
            !preservesProgram(latest, result.snapshot)) continue;
        result.repairs = mergeRecords(this.#raw, edits, result.repairs ?? []);
        // 未解决的诊断已经按原文发送过，避免每次候选重报。
        delete result.diagnostics;
        records.push(record);
        remaining = compiler.unresolvedCount;
        selected = { compiler, result };
      } catch {
        // 单个候选不可信，不能中断其他独立目标及主生成。
      }
    }
    if (!selected) return;
    this.#compiler = selected.compiler;
    this.#records = records.sort((a, b) => a.start - b.start);
    return { result: selected.result, count: records.length };
  }
}
