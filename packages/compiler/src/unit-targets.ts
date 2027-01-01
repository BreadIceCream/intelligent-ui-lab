import * as t from '@babel/types';
import type { SourceFault, SourceItem } from '@iui/parser';
import {
  maxUnitSetupLength, maxUnitSourceLength,
  type ModelProtocol, type RepairBlocker, type RepairRecord, type RepairTargetInput,
} from '@iui/protocol';
import type { DependencyIssue } from './dependencies';
import { CompileError, type CompileDiagnostic } from './diagnostic';
import { compileItems } from './program';
import type { RepairSkip, RepairTarget } from './repair-targets';
import { staticKey } from './reference-sites';
import { repairScope, unitNames } from './repair-scope';
import { inspectUnit, preservesUnit, type UnitEnvironment } from './unit-contract';
import { viewCandidate, type ViewContext } from './view-recovery';
import {
  decodeUnit, rangeAt, readUnitDeclaration, readUnitJsx, readUnitSetup, unitText, type UnitState,
} from './unit-syntax';

export type UnitFault = { node: t.JSXElement; diagnostic: CompileDiagnostic; locals?: ReadonlySet<string>; view?: ViewContext };
type UnitTarget = Extract<RepairTarget, { kind: 'unit' }>;
type Inspection = NonNullable<ReturnType<typeof inspectUnit>>;
type UnitScope = NonNullable<RepairTargetInput['scope']>;
type Range = Pick<RepairRecord, 'start' | 'end'>;
export type UnitContract = {
  environment: UnitEnvironment;
  occupied: ReadonlySet<string>;
  original: Inspection;
  scripts: readonly SourceItem[];
  view?: { context: ViewContext; node: t.JSXElement };
  declaration?: { name: string; initializer: t.Expression };
};

function scalarState(state: UnitState): boolean {
  return typeof state.initial !== 'object';
}

function overlaps(left: Range, right: Range): boolean {
  return left.start < right.end && right.start < left.end;
}

function hasAffectedWrite(issue: DependencyIssue, issues: readonly DependencyIssue[]) {
  const affected = new Set(issue.provides);
  let size: number;
  do {
    size = affected.size;
    for (const dependent of issues) {
      if (dependent !== issue && !dependent.reads.some(name => affected.has(name))) continue;
      if (dependent.writesExistingData) return true;
      for (const name of dependent.provides) affected.add(name);
    }
  } while (size !== affected.size);
  return false;
}

function stateType({ initial }: UnitState): string {
  return Array.isArray(initial) ? 'array' : typeof initial;
}

function scopeFor(language: UnitScope['language'], original: Inspection, states: ReadonlyMap<string, UnitState>, canDeclare: boolean) {
  const components: string[] = [...original.components];
  if (language === 'jsx' && (original.unnamedRoot || original.reserved.nodes > 1) && !components.includes('Box')) components.push('Box');
  if (original.unnamedRoot && !components.includes('Text')) components.push('Text');
  const involvedStates = [...states.values()];
  if (involvedStates.length > 24) return;
  return {
    language, components, canDeclare,
    ...(original.controls.some(control => control.bindings.size) && {
      fixedProps: original.controls.map(({ type, bindings }) => ({ type, props: [...bindings.keys()] })),
    }),
    ...(language === 'jsx' && original.reserved.nodes > 1 && original.preserved.size > 0 &&
      { requiredLeaves: Object.fromEntries(original.preserved) }),
    states: involvedStates.map(state => ({ name: state.name, setter: state.setter, type: stateType(state) })),
  };
}

function setupPosition(item: Pick<SourceFault, 'blockStart'>, start: number): number | undefined {
  const at = item.blockStart;
  if (at !== undefined && Number.isInteger(at) && at >= 0 && at <= start) return at;
}

/** 模型没有获得执行权限。先界定可提出修改的单元，候选的正确性在返回后复核。 */
export function findUnitTargets(
  items: SourceItem[], issues: readonly DependencyIssue[], faults: Iterable<UnitFault>, source: string,
  protocol: ModelProtocol, final: boolean, precise: readonly RepairTarget[], skipped: RepairSkip[],
  isolated: SourceItem[] = items, index = repairScope(items, issues),
): RepairTarget[] {
  const candidates: UnitTarget[] = [];
  const { scriptFaults, recoverableDeclarations, conflictingDeclarations } = index;
  const occupied = new Set(index.occupied);
  const scripts = isolated.filter(item => item.kind === 'script' && item.body.length);
  const waiting = skipped.filter(entry => entry.reason === 'waiting');
  // 更小的授权或尚在等待的同一根因已有负责人。其余路径必须返回单元或明确的排除依据。
  function decide(range: Range, location: Range, inspect: () => UnitTarget | RepairBlocker | 'waiting') {
    if (precise.some(target => overlaps(target, range)) || waiting.some(target => overlaps(target, range))) return;
    const result = inspect();
    if (typeof result !== 'string') candidates.push(result);
    else if (result === 'waiting') skipped.push({ start: location.start, end: location.end, reason: 'waiting' });
    else skipped.push({ start: location.start, end: location.end, reason: 'no-safe-edit', blocker: result });
  }

  function authorize(
    range: Range, body: string, language: UnitScope['language'], expression: t.Expression, problem: string,
    options: { declaration?: string; missing?: string[]; setupAt?: number; jsxOffset?: number;
      rawJsx?: boolean; fault?: UnitFault } = {},
  ): UnitTarget | RepairBlocker {
    if (body.length > maxUnitSourceLength) return 'limit';
    if (!unitText(body) || (language === 'js' && t.isFunction(expression))) return 'boundary';
    const locals = options.fault?.locals;
    const env = index.at(language === 'jsx' ? Infinity : range.start, locals, options.fault?.view);
    let blocker: RepairBlocker = 'authority';
    const original = inspectUnit(expression, { ...env, missing: new Set(options.missing) },
      true, reason => { blocker = reason; });
    if (!original) return blocker;
    if (original.reads.size > 16) return 'limit';
    const required = [...original.reads];
    const available = original.available;
    if (available.size > 32) return 'limit';
    const written = new Set(original.controls.flatMap(control => [...control.writes]));
    const states = new Map([...env.states].filter(([name]) => written.has(name)));
    const needsSetup = original.controls.some(control => control.setup);
    // 原来的读取、事件语法和写入目标可以不匹配。不能凭空增加旧状态的写权限。
    if ((needsSetup && options.setupAt === undefined) ||
        original.controls.some(control => control.event === 'onClick' && !control.writes.size)) return 'authority';
    const scope = scopeFor(language, original, states, needsSetup);
    if (!scope || scope.components.length > 16) return 'limit';
    const { declaration, jsxOffset } = options;
    return {
      ...rangeAt(source, range.start, range.end), kind: 'unit', jsxOffset,
      ...(needsSetup && { setupAt: options.setupAt }),
      reserved: options.rawJsx || locals ? { nodes: 0, events: 0 } : original.reserved,
      contract: {
        environment: { names: available, states, scalars: env.scalars, effects: env.effects }, occupied, original, scripts,
        ...(options.fault?.view && { view: { context: options.fault.view, node: options.fault.node } }),
        declaration: declaration === undefined ? undefined : { name: declaration, initializer: expression },
      },
      input: {
        id: `unit-${range.start}-${range.end}`, kind: 'unit', source: body, available: [...available], required, scope,
        problem: problem.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 200) || '原单元未通过校验，请核对源码和契约。',
      },
    };
  }

  for (const fault of faults) {
    const { node, diagnostic } = fault;
    const start = node.start;
    const end = node.end;
    // 来自已定位的 JSX 节点。没有有效源码边界时不得猜测位置。
    if (start == null || end == null) continue;
    decide({ start, end }, { start, end: start + 1 }, () => {
      const host = items.find(item => item.kind === 'jsx' && item.node.start != null && item.node.end != null &&
        item.node.start <= start && end <= item.node.end);
      // 渐进预览可以暂时补全外层标签，修复只允许修改已经到达的原文。
      if (host?.kind !== 'jsx' || host.blockStart === undefined ||
          (!node.openingElement.selfClosing && !node.closingElement)) return final ? 'boundary' : 'waiting';
      // 动态单元必须保留真实的外层作用域，不能用同名的虚拟参数代替。
      if (fault.locals && !fault.view) return 'boundary';
      if (end - start > maxUnitSourceLength * (protocol === 'json' ? 6 : 1)) return 'limit';
      const body = decodeUnit(source, start, end, protocol);
      if (body && body.length > maxUnitSourceLength) return 'limit';
      if (!body) return 'boundary';
      return authorize({ start, end }, body, 'jsx', node, diagnostic.message, {
        setupAt: fault.locals ? undefined : setupPosition(host, start),
        jsxOffset: start, fault,
      });
    });
  }
  for (const issue of issues) {
    if (issue.kind === 'blocked') continue;
    decide(issue, issue.sites?.[0] ?? issue, () => {
      if (hasAffectedWrite(issue, issues)) return 'effects';
      if (issue.source.length > maxUnitSourceLength) return 'limit';
      if (issue.kind === 'missing') {
        // 无法界定单一声明或静态字段所有权时，不授权扩大为整段脚本。
        if (!issue.initializer || issue.provides.length !== 1 || !issue.sites?.length ||
            issue.sites.some(site => site.role !== 'read' || site.deferred) ||
            issue.missing.some(name => !issue.sites!.some(site => site.name === name))) return 'boundary';
        if (!final) return 'waiting';
        const declaration = readUnitDeclaration(issue.source);
        if (declaration?.declarations[0].id.name !== issue.provides[0]) return 'boundary';
        return authorize(issue, issue.source, 'js', issue.initializer, '独立 const 计算读取了未声明名称。',
          { declaration: issue.provides[0], missing: issue.missing });
      }
      const fault = scriptFaults.find(entry => entry.start === issue.start && entry.end === issue.end);
      if (!fault) return 'boundary';
      if (fault.kind === 'js') {
        const declaration = recoverableDeclarations.get(fault);
        if (!declaration || conflictingDeclarations.has(declaration.id.name)) return 'boundary';
        return authorize(fault, fault.content, 'js', declaration.init, '已闭合代码块中的独立 const 有语法错误。',
          { declaration: declaration.id.name });
      }
      const expression = readUnitJsx(fault.content, true);
      return expression ? authorize(fault, fault.content, 'jsx', expression, '已闭合的独立 JSX 块有语法错误。',
        { setupAt: setupPosition(fault, fault.start), jsxOffset: fault.start, rawJsx: true }) : 'boundary';
    });
  }

  const result: UnitTarget[] = [];
  candidates.sort((left, right) => (left.end - left.start) - (right.end - right.start));
  for (const candidate of candidates) {
    if (!result.some(target => overlaps(target, candidate))) result.push(candidate);
  }
  // 仅在可能新增状态时收集原文中的自由引用，防止新增名字捕获其他单元的引用。
  if (result.some(target => target.setupAt !== undefined)) {
    for (const issue of issues) for (const name of issue.missing) occupied.add(name);
    const views = items.flatMap(item => item.kind === 'jsx' ? [t.expressionStatement(item.node)] : []);
    for (const name of unitNames(views).free) occupied.add(name);
  }
  return result.sort((left, right) => left.start - right.start);
}

function sameDeclarationShape(original: t.Expression, candidate: t.Expression): boolean {
  if (t.isFunction(candidate)) return false;
  if (t.isArrayExpression(original)) return t.isArrayExpression(candidate);
  if (!t.isObjectExpression(original)) return true;
  if (!t.isObjectExpression(candidate) || candidate.properties.length !== original.properties.length) return false;
  const seen = new Set<string>();
  return original.properties.every((property, index) => {
    const next = candidate.properties[index];
    if (!t.isObjectProperty(property) || !t.isObjectProperty(next)) return false;
    const key = staticKey(property);
    if (key === undefined || seen.has(key) || key !== staticKey(next)) return false;
    seen.add(key);
    return true;
  });
}

type UnitRepair = { record: RepairRecord; states: string[] };
export type UnitRepairReview = { repair: UnitRepair } | { feedback?: string };

export function reviewUnitRepair(
  target: UnitTarget, replacement: string, setup: string | null | undefined, protocol: ModelProtocol,
): UnitRepairReview {
  if (!unitText(replacement, maxUnitSourceLength)) return {};
  const { contract, input, start, end, line, column, setupAt } = target;
  const value = replacement.trim();
  const environment = {
    names: new Set(contract.environment.names), states: new Map(contract.environment.states),
    scalars: new Set(contract.environment.scalars), effects: contract.environment.effects, originalControls: contract.original.controls,
  };
  const added = new Set<string>();
  let insert: RepairRecord['setup'];
  const scripts = [...contract.scripts];
  if (setup != null) {
    if (setupAt === undefined || !unitText(setup, maxUnitSetupLength)) return {};
    const declarations = readUnitSetup(setup);
    if (!declarations) return { feedback: '状态区只允许独立的 const [状态, setter] = useState(字面量) 声明。' };
    const newBindings = new Set<string>();
    for (const state of declarations.states) {
      for (const name of [state.name, state.setter]) {
        if (contract.occupied.has(name) || newBindings.has(name)) return {};
        newBindings.add(name);
      }
      added.add(state.name);
      environment.names.add(state.name);
      environment.states.set(state.name, state);
      if (scalarState(state)) environment.scalars.add(state.name);
    }
    scripts.push({ kind: 'script', body: declarations.body, line: 1 });
    insert = { at: setupAt, text: setup.trim() };
  }

  let candidate: SourceItem;
  let expression: t.Expression;
  if (input.scope?.language === 'js') {
    const declaration = readUnitDeclaration(value);
    if (!declaration) return { feedback: '替换必须是完整的独立 const 声明。' };
    expression = declaration.declarations[0].init;
    if (!contract.declaration || declaration.declarations[0].id.name !== contract.declaration.name || insert ||
        !sameDeclarationShape(contract.declaration.initializer, expression)) return {};
    candidate = { kind: 'script', body: [declaration], line: 1 };
  } else {
    const node = readUnitJsx(value);
    if (!node) return { feedback: '替换必须是一个完整、独立的 JSX 元素。' };
    expression = node;
    candidate = { kind: 'jsx', node: contract.view ? viewCandidate(contract.view.context, contract.view.node, node) : node, line: 1 };
  }
  const inspected = inspectUnit(expression, environment, false);
  const { scope } = input;
  if (!inspected || !scope || [...inspected.components].some(type => !scope.components.includes(type)) ||
      !preservesUnit(contract.original, inspected, added)) return {};
  try {
    // 只用实际已通过审计的脚本。用假常量代替派生读取会抹掉它与写状态间的关系。
    compileItems([...scripts, candidate], 'unit-review');
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { feedback: '候选未满足组件属性、结构或状态契约。只调整目标内的代码。' };
  }
  const leading = /^\s*/u.exec(input.source)![0];
  const trailing = /\s*$/u.exec(input.source)![0];
  const terminator = input.scope?.language === 'js' && !value.endsWith(';') ? ';' : '';
  const text = `${leading}${value}${terminator}${trailing}`;
  return {
    repair: {
      record: {
        method: 'model', code: input.scope?.language === 'js' ? 'model.js' : 'model.jsx', start, end, line, column,
        replacement: protocol === 'json' ? JSON.stringify(text).slice(1, -1) : text,
        ...(insert && { setup: insert }),
      },
      states: [...added],
    },
  };
}

export function makeUnitRepair(
  target: UnitTarget, replacement: string, setup: string | null | undefined, protocol: ModelProtocol,
): UnitRepair | undefined {
  const result = reviewUnitRepair(target, replacement, setup, protocol);
  if ('repair' in result) return result.repair;
}
