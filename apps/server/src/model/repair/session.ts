import { inspectPlan, SourceCompiler, type CompileResult, type RepairIdentity, type RepairTarget } from '@iui/compiler';
import {
  applyRepairRecords, maxModelSourceBytes, maxRepairDecisions, type ModelRequest, type ProgramSnapshot,
  type RepairBlocker, type RepairDecision, type RepairReason, type RepairRecord,
} from '@iui/protocol';
import { isDeepStrictEqual } from 'node:util';
import { groupTargets, preservesIsolation, reviewGroup, type Replacement, type ReviewedEdits } from './review';
import { mergeRecords, originalCoordinates, originalDiagnostic, preservesPlan, repairIdentities } from './overlay';

type Location = Pick<RepairRecord, 'start' | 'end'>;
type Preflight = (group: readonly RepairTarget[]) => boolean;
type Correction = { input: RepairTarget['input']; feedback: string };

function rangeKey(range: Location | undefined) {
  return range ? `${range.start}:${range.end}` : '';
}

/** 单条回答的三份数据独立保存：上游原文、获准的替换、当前编译器。 */
export class RepairSession {
  #compiler: SourceCompiler;
  #records: RepairRecord[] = [];
  #prefix?: { raw: string; effective: string };
  readonly #attempted = new Set<string>();
  readonly #corrections = new Map<string, Correction>();
  #reserved = new Map<number, RepairIdentity['reserved']>();
  readonly #reported = new Set<string>();
  readonly #decisions: RepairDecision[] = [];
  #plan?: ReturnType<SourceCompiler['repairPlan']>;
  #coordinates = originalCoordinates('', []);
  #raw = '';
  #beforeRepair?: { length: number; program?: ProgramSnapshot };
  #final = false;
  #conflict?: Location;
  #deferredPlan?: ReturnType<SourceCompiler['repairPlan']>;

  get awaitingView() { return !!this.#deferredPlan; }
  get canResume() {
    return !!this.#conflict || this.#final || this.#deferredPlan !== this.#compiler.repairPlan(this.#final);
  }

  constructor(private readonly request: ModelRequest) {
    this.#compiler = this.fresh();
  }

  private fresh(identities?: RepairIdentity[]) {
    return new SourceCompiler(this.request.answerId, {
      protocol: this.request.protocol, recover: true, repairIdentities: identities,
    });
  }

  get length() { return this.#raw.length; }
  get publicationClosed() { return !!this.#conflict; }
  get incomplete() { return this.publicationClosed || this.#compiler.hasUnresolvedErrors; }

  markdownDelta(cursor?: Parameters<SourceCompiler['markdownDelta']>[0]) {
    if (!this.#conflict) return this.#compiler.markdownDelta(cursor);
  }

  report(location: Location, reason: RepairReason, blocker?: RepairBlocker) {
    if (this.#reported.size >= maxRepairDecisions) return;
    const range = this.#coordinates.locate(location);
    if (!range || /[\r\n\u2028\u2029]/u.test(this.#raw[range.start])) return;
    const key = `${range.start}:${reason}`;
    if (this.#reported.has(key)) return;
    this.#reported.add(key);
    this.#decisions.push({ reason, line: range.line, column: range.column, ...(blocker && { blocker }) });
  }

  takeDecisions() {
    return this.#decisions.splice(0);
  }

  targets(limit: number, skip?: 'disabled' | 'unavailable' | 'budget', canSend?: Preflight) {
    if (!this.incomplete || !Number.isSafeInteger(limit) || limit <= 0) return [];
    if (this.#conflict) {
      this.report(this.#conflict, 'no-safe-edit', 'boundary');
      return [];
    }
    const plan = this.#compiler.repairPlan(this.#final);
    if (this.#plan !== plan) {
      this.#coordinates = originalCoordinates(this.#raw, this.#records);
      this.#plan = plan;
    }
    for (const entry of plan.skipped) {
      this.report(entry, entry.reason, entry.reason === 'no-safe-edit' ? entry.blocker : undefined);
    }
    const selected: RepairTarget[] = [];
    let retry: { key: string; target: RepairTarget } | undefined;
    for (const group of groupTargets(plan.targets)) {
      const keys = group.map(target => rangeKey(this.#coordinates.offsets(target)));
      if (keys.some(key => !key)) continue;
      const first = group[0];
      const unit = first.kind === 'unit';
      const correction = unit && this.#corrections.get(keys[0]);
      if (!correction && keys.some(key => this.#attempted.has(key))) continue;
      // 已知该声明会写入保留数据时无需付费。下游在途变化另由候选复核处理。
      const externalWrite = this.#compiler.issues.some(issue => issue.writesExistingData &&
        group.some(target => target.start >= issue.start && target.end <= issue.end));
      if (externalWrite) {
        this.report(first, 'no-safe-edit', 'effects');
        continue;
      }
      let request = group;
      if (correction) {
        // key 来自不可变原文。其他修复可以平移有效区间及其临时 id，不能改变目标内容或授权。
        if (!first.input.scope || !isDeepStrictEqual({ ...correction.input, id: first.input.id }, first.input)) {
          this.#corrections.delete(keys[0]);
          this.report(first, 'stale');
          continue;
        }
        request = [{ ...first, input: {
          ...first.input, scope: { ...first.input.scope, feedback: correction.feedback },
        } }];
      }
      if (group.length <= limit && canSend && !canSend(request)) {
        this.report(first, 'no-safe-edit', 'context');
        continue;
      }
      if (skip || group.length > limit) {
        this.report(first, skip ?? 'budget');
        continue;
      }
      // 单元连同可选的声明只占一个目标，独立成批。未尝试过的目标优先。
      if (correction) {
        retry ??= { key: keys[0], target: request[0] };
        continue;
      }
      if ((selected.length && unit) || selected.length + group.length > limit) break;
      for (const key of keys) this.#attempted.add(key);
      selected.push(...group);
      if (unit || selected.length === limit) break;
    }
    if (!selected.length && retry) {
      this.#corrections.delete(retry.key);
      return [retry.target];
    }
    return selected;
  }

  // 仅主流可保留先前界面继续收取原文。试编译仍按 diagnostic 拒绝候选。
  private streamUpdate(result: CompileResult): CompileResult {
    if (result.declarationConflict && result.diagnostic) {
      this.#conflict = result.declarationConflict;
      this.#coordinates = originalCoordinates(this.#raw, this.#records);
      return { diagnostics: [...(result.diagnostics ?? []), result.diagnostic] };
    }
    if (!result.suspended) return result;
    return result.diagnostics ? { diagnostics: result.diagnostics } : {};
  }

  compile(raw: string, final = false): CompileResult {
    const prefix = this.#prefix;
    if (prefix && !raw.startsWith(prefix.raw)) {
      return { diagnostic: { stage: 'input', line: 1, message: '原文已变化，不能沿用先前的修复' } };
    }
    this.#raw = raw;
    this.#final = final;
    if (!this.#conflict && !prefix) return this.streamUpdate(this.#compiler.replace(raw, final));
    try {
      if (Buffer.byteLength(raw) > maxModelSourceBytes) throw new RangeError();
      if (this.#conflict || !prefix) return {};
      // 已提交的修复整组验过原文位置。追加流只需拼接后文，下一组候选仍按完整原文复核。
      const effective = prefix.effective + raw.slice(prefix.raw.length);
      const result = this.streamUpdate(this.#compiler.replace(effective, final));
      const original = (d: NonNullable<CompileResult['diagnostic']>) => originalDiagnostic(raw, this.#records, d);
      if (result.diagnostic) result.diagnostic = original(result.diagnostic);
      if (result.diagnostics) result.diagnostics = result.diagnostics.map(original);
      if (result.snapshot) {
        result.repairs = result.repairs?.length ? mergeRecords(raw, this.#records, result.repairs) : [...this.#records];
      }
      return result;
    } catch {
      return { diagnostic: { stage: 'input', line: 1, message: '修复后原文超限' } };
    }
  }

  /** 单向流不知道客户端的试算结果。仅在修复后还收到新内容时，收尾复核一次原文分支。 */
  terminalBaseline(publishedVersion: number) {
    const before = this.#beforeRepair;
    if (this.#conflict || !this.#final || !before || before.length >= this.#raw.length) return;
    try {
      const result = this.fresh().replace(this.#raw, true);
      const program = result.snapshot;
      if (result.diagnostic || !program) return;
      const plan = inspectPlan(program);
      if (!plan.root.children?.length ||
          !preservesPlan(before.program && inspectPlan(before.program), plan, plan.states, { allowMarkdownAppend: true })) return;
      // 动态视图、派生输出或事件可独立就绪，即使静态节点树完全相同。
      if (before.program && isDeepStrictEqual({ ...before.program, version: program.version }, program)) return;
      return {
        program: { ...program, version: publishedVersion + 1 },
        ...(result.repairs?.length && { repairs: result.repairs }),
      };
    } catch {
      // 独立内容也必须完整通过编译与权限检查。不可用时仍保留最后成功的界面。
      return;
    }
  }

  /** 在最新完整前缀上试编译。流只追加，旧目标必须仍然存在且上下文完全匹配。 */
  accept(targets: readonly RepairTarget[], repairs: Replacement[], latest?: ProgramSnapshot) {
    // 收尾时可能出现排在本批前面的缺名目标。预算只限制请求，不应把在途目标挤出复核列表。
    this.#deferredPlan = undefined;
    if (this.#conflict) {
      for (const target of targets) this.report(target, 'stale');
      return;
    }
    const current = this.#compiler.repairTargets(this.#final);
    const coordinates = originalCoordinates(this.#raw, this.#records);
    const groups = [];
    for (const group of groupTargets(targets)) {
      const result = reviewGroup(group, current, repairs, this.request.protocol, coordinates);
      if (typeof result === 'string') this.report(group[0], result);
      else if ('feedback' in result) {
        const target = group[0];
        this.report(target, 'validation');
        const key = rangeKey(coordinates.offsets(target));
        // 首次可纠正的局部验证失败才允许一次反馈，越界、过期、放弃和重复提议不重发。
        if (key && target.kind === 'unit' && target.input.scope && !target.input.scope.feedback) {
          this.#corrections.set(key, { input: target.input, feedback: result.feedback });
        }
      } else groups.push({ first: group[0], ...result });
    }

    let records = this.#records;
    let reserved = this.#reserved;
    let selected: { compiler: SourceCompiler; result: CompileResult } | undefined;
    const suspendedStates = this.#compiler.suspendedStates;
    const tryEdits = (additions: RepairRecord[], unit?: ReviewedEdits['unit']) => {
      try {
        const edits = [...records, ...additions].sort((a, b) => a.start - b.start);
        const effective = applyRepairRecords(this.#raw, edits);
        const nextReserved = unit && additions[0].code === 'model.jsx'
          ? new Map(reserved).set(additions[0].start, unit.reserved) : reserved;
        const compiler = this.fresh(repairIdentities(edits, nextReserved));
        const result = compiler.replace(effective, this.#final);
        if (result.diagnostic ||
            !preservesIsolation(selected?.compiler ?? this.#compiler, compiler, this.#raw, records, edits)) return;
        const plan = result.snapshot && inspectPlan(result.snapshot);
        if (!plan?.root.children?.length) {
          if (!this.#final && !(latest && inspectPlan(latest).root.children?.length)) {
            this.#deferredPlan = this.#compiler.repairPlan(this.#final);
          }
          return;
        }
        const previous = selected?.result.snapshot ?? latest;
        if (!preservesPlan(previous && inspectPlan(previous), plan, suspendedStates, { addedStates: unit?.states })) return;
        result.repairs = mergeRecords(this.#raw, edits, result.repairs ?? []);
        // 已按原文报告过的错误不用重报，挂起期间才首次检查到的界面错误不能丢失。
        if (suspendedStates && result.diagnostics) {
          result.diagnostics = result.diagnostics.map(d => originalDiagnostic(this.#raw, edits, d));
        } else delete result.diagnostics;
        reserved = nextReserved;
        records = edits;
        selected = { compiler, result };
        return true;
      } catch {
        // 不可信候选不能中断主流，独立的合法修改仍可试编译。
      }
    };
    // 同一调用可能依赖多个缺失值，逐个修复仍会阻塞。此时先验证整批候选。
    if (groups.length > 1) tryEdits(groups.flatMap(group => group.edits));
    if (!selected && !this.awaitingView) for (const group of groups) {
      if (!tryEdits(group.edits, group.unit) && !this.awaitingView) this.report(group.first, 'validation');
    }
    if (!selected) return;
    const count = records.length - this.#records.length;
    this.#deferredPlan = undefined;
    this.#beforeRepair ??= { length: this.#raw.length, program: latest };
    this.#compiler = selected.compiler;
    this.#prefix = { raw: this.#raw, effective: selected.compiler.source };
    this.#reserved = reserved;
    this.#records = records;
    return { result: selected.result, count };
  }
}
