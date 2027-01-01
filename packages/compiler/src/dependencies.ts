import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import { normalizeProgramStates, type ModelProtocol, type ProgramSnapshot } from '@iui/protocol';
import { localEvaluation, primitiveLiteral } from './dependency-effects';
import { referenceReader, type ReferenceSite } from './reference-sites';
import { CompileError, CompileLimitError } from './diagnostic';
import { ScriptScope } from './expression';
import { deniedNativeReferences, nativeGlobals } from './native-policy';
import { readUnitState } from './unit-syntax';

// Babel 7 的 CommonJS 入口在原生 ESM 与 Vite 中展开方式不同。
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;
export type DependencyIssue = {
  key: string;
  kind: 'syntax' | 'missing' | 'blocked';
  line: number;
  column: number;
  start: number;
  end: number;
  source: string;
  missing: string[];
  provides: string[];
  reads: string[];
  sites?: ReferenceSite[];
  /** 复用已定位到协议原文的 Babel 节点，绝不向模型发送语法树。 */
  initializer?: t.Expression;
};

type Script = Extract<SourceItem, { kind: 'script' }>;
type Unit = {
  statement: t.Statement;
  path?: NodePath;
  unresolved?: NodePath<t.Identifier>[];
  data?: string;
  scalar?: string;
  setter?: string;
  provides: string[];
  reads: Map<string, { provider?: Unit; site: t.Identifier }>;
};

export type DependencyUnit = {
  start: number;
  blocked: boolean;
  /** 跨出恢复区时只允许读取已有的不可变数据。 */
  reads: { start: number; data: boolean }[];
};

function isIntrinsic(unit: Unit, name: string): boolean {
  return nativeGlobals.has(name) && !unit.path?.scope.getBinding(name) && !unit.reads.get(name)?.provider;
}

function localDeclaration(unit: Unit, missing: ReadonlySet<t.Identifier>) {
  const node = unit.path!.node;
  if (t.isVariableDeclaration(unit.statement) && (unit.statement.kind === 'using' || unit.statement.kind === 'await using')) {
    return false;
  }
  // 已声明的原始值不会触发对象的隐式转换。引用按 Babel 定位，不能用同名局部变量替代。
  const scalar = (site: t.Identifier) => {
    const edge = unit.reads.get(site.name);
    return edge?.site === site && edge.provider?.scalar === site.name;
  };
  return localEvaluation(node, missing, name => isIntrinsic(unit, name), scalar) !== 'unknown';
}

function immutableDeclaration(statement: t.Statement, node: t.Node) {
  if (!t.isVariableDeclarator(node) || !t.isVariableDeclaration(statement, { kind: 'const' })) return {};
  // 初始化成功后，这些运算的结果一定是标量。状态数据由运行时验证并深度冻结。
  const { id, init } = node;
  if (t.isIdentifier(id) && (primitiveLiteral(init) || t.isUnaryExpression(init) ||
      t.isBinaryExpression(init) || t.isTemplateLiteral(init))) return { data: id.name, scalar: id.name };
  const state = readUnitState(node);
  return state ? { data: state.name, setter: state.setter, ...(typeof state.initial !== 'object' && { scalar: state.name }) } : {};
}

function describeUnits(ordered: readonly Unit[], blocked: ReadonlySet<Unit>): DependencyUnit[] {
  return ordered.flatMap(unit => {
    const start = unit.path?.node.start;
    if (start == null) return [];
    const reads: DependencyUnit['reads'] = [];
    for (const [name, { provider }] of unit.reads) {
      const providerStart = provider?.path?.node.start;
      if (provider && providerStart != null) reads.push({ start: providerStart, data: provider.data === name });
    }
    return [{ start, blocked: blocked.has(unit), reads }];
  });
}

function isCapabilityUse(path: NodePath<t.Identifier>): boolean {
  let receiver: NodePath = path;
  while ((receiver.parentPath?.isMemberExpression() || receiver.parentPath?.isOptionalMemberExpression()) && receiver.key === 'object') {
    receiver = receiver.parentPath;
  }
  const parent = receiver.parentPath;
  return !!parent && (
    (receiver.key === 'callee' && (parent.isCallExpression() || parent.isOptionalCallExpression() || parent.isNewExpression()))
    || (receiver.key === 'tag' && parent.isTaggedTemplateExpression())
    || (receiver.key === 'left' && (parent.isAssignmentExpression() || parent.isForInStatement() || parent.isForOfStatement()))
    || (receiver.key === 'argument' && (parent.isUpdateExpression() || parent.isUnaryExpression({ operator: 'delete' })))
  );
}

function analyzeScript(
  item: Script, available: Map<string, Unit>, ordered: Unit[], auditMissing: Set<t.Identifier>,
): Map<t.Node, Unit> {
  const units = new Map<t.Node, Unit>();
  const providers = new Map<t.Identifier, Unit>();
  function add(statement: t.Statement, node: t.Statement | t.VariableDeclarator) {
    const unit: Unit = { statement, ...immutableDeclaration(statement, node), provides: [], reads: new Map() };
    units.set(node, unit);
    ordered.push(unit);
  }

  function owner(path: NodePath): Unit | undefined {
    for (let site: NodePath | null = path; site; site = site.parentPath) {
      const unit = units.get(site.node);
      if (unit) return unit;
    }
  }

  for (const statement of item.body) {
    if (t.isVariableDeclaration(statement)) {
      for (const declaration of statement.declarations) {
        add(statement, declaration);
      }
    } else {
      add(statement, statement);
    }
  }

  let current: Unit | undefined;
  function reference(path: NodePath, site: t.Identifier, canBeMissing: boolean) {
    if (!current) return;
    const { name } = site;
    const binding = path.scope.getBinding(name);
    const provider = binding ? providers.get(binding.identifier) : available.get(name);
    if (provider === current || (binding && !provider)) return;
    if (!provider) {
      if (!canBeMissing || nativeGlobals.has(name) || deniedNativeReferences.has(name) || name.startsWith('$iui')
          || path.scope.hasBinding(name)) return;
      auditMissing.add(site);
      if (path.isIdentifier()) (current.unresolved ??= []).push(path);
    }
    if (!current.reads.has(name)) current.reads.set(name, { provider, site });
  }

  function write(path: NodePath, target: t.Node) {
    for (const site of Object.values(t.getBindingIdentifiers(target))) reference(path, site, false);
  }

  try {
    visit(t.file(t.program(item.body)), {
      enter(path) {
        const unit = units.get(path.node);
        if (unit) {
          unit.path = path;
          current = unit;
        }
      },
      exit({ node }) {
        if (units.has(node)) current = undefined;
      },
      Program(path) {
        // 只登记程序作用域绑定。函数、循环和语句块自己的词法名不跨单元传播。
        for (const [name, binding] of Object.entries(path.scope.bindings)) {
          const unit = owner(binding.path);
          if (!unit) continue;
          unit.provides.push(name);
          providers.set(binding.identifier, unit);
        }
      },
      ReferencedIdentifier(path) {
        if (path.isIdentifier()) reference(path, path.node, !isCapabilityUse(path));
      },
      VariableDeclarator(path) { if (path.node.init) write(path, path.node.id); },
      AssignmentExpression(path) { write(path, path.node.left); },
      UpdateExpression(path) { write(path, path.node.argument); },
      'ForInStatement|ForOfStatement'(path) {
        if (path.isForInStatement() || path.isForOfStatement()) write(path, path.node.left);
      },
    });
  } catch (error) {
    if (error instanceof RangeError) {
      throw new CompileLimitError('compile', item.line, '计算语法最多允许 64 层嵌套', undefined, { code: 'compile.complexity-limit' });
    }
    throw error;
  }

  for (const unit of units.values()) {
    for (const name of unit.provides) available.set(name, unit);
  }
  return units;
}

function readStatement(source: string, protocol: ModelProtocol, start: number, end: number): string {
  const raw = source.slice(start, end);
  return protocol === 'json' ? JSON.parse(`"${raw}"`) : raw;
}

function statementIssue(
  statement: t.Statement, site: t.Node, kind: Exclude<DependencyIssue['kind'], 'syntax'>,
  source: string, protocol: ModelProtocol,
): DependencyIssue {
  const { start, end, loc } = statement;
  if (start == null || end == null || !loc) throw new Error('缺少脚本语句原文位置');
  const position = site.loc?.start ?? loc.start;
  const declaration = t.isVariableDeclaration(statement, { kind: 'const' }) && statement.declarations.length === 1
    ? statement.declarations[0] : undefined;
  return {
    key: `script:${start}:${end}`, kind, line: position.line, column: position.column + 1,
    start, end, source: readStatement(source, protocol, start, end), missing: [], provides: [], reads: [],
    ...(declaration?.init && t.isIdentifier(declaration.id) && { initializer: declaration.init }),
  };
}

function removeBlocked(item: Script, units: ReadonlyMap<t.Node, Unit>, blocked: ReadonlySet<Unit>): Script {
  const body = item.body.flatMap((statement): t.Statement[] => {
    const remove = (node: t.Node) => blocked.has(units.get(node)!);
    if (!t.isVariableDeclaration(statement)) return remove(statement) ? [] : [statement];
    const declarations = statement.declarations.filter(declaration => !remove(declaration));
    if (declarations.length === statement.declarations.length) return [statement];
    return declarations.length ? [{ ...statement, declarations }] : [];
  });
  return { ...item, body };
}

function blockedUnits(ordered: readonly Unit[]): Set<Unit> {
  const blocked = new Set<Unit>();
  const dependents = new Map<Unit, Unit[]>();
  for (const unit of ordered) {
    for (const { provider } of unit.reads.values()) {
      if (!provider) blocked.add(unit);
      else {
        const list = dependents.get(provider);
        if (list) list.push(unit);
        else dependents.set(provider, [unit]);
      }
    }
  }
  // 函数提升和闭包会产生反向边或循环。Set 迭代也处理本轮新增的依赖者。
  for (const unit of blocked) for (const dependent of dependents.get(unit) ?? []) blocked.add(dependent);
  return blocked;
}

export function isolateDependencies(items: SourceItem[], source: string, protocol: ModelProtocol): {
  items: SourceItem[]; issues: DependencyIssue[]; units: DependencyUnit[]; discardedChecks: number;
  conflict?: { error: CompileError; states: ProgramSnapshot['states'] };
} {
  const issues: DependencyIssue[] = [];
  const available = new Map<string, Unit>();
  const ordered: Unit[] = [];
  const auditMissing = new Set<t.Identifier>();
  const scripts = new Map<Script, Map<t.Node, Unit>>();
  for (const item of items) {
    if (item.kind !== 'script') continue;
    if (item.fault) {
      const { kind, start, end, content, errorLine, errorColumn } = item.fault;
      issues.push({
        key: `${kind}:${start}:${end}`, kind: 'syntax', line: errorLine, column: errorColumn,
        start, end, source: content, missing: [], provides: [], reads: [],
      });
    } else if (item.body.length) {
      scripts.set(item, analyzeScript(item, available, ordered, auditMissing));
    }
  }

  if (!auditMissing.size) return { items, issues, units: describeUnits(ordered, new Set()), discardedChecks: 0 };

  // 以同一权限编译器审计完整脚本，再丢弃审计生成的程序。
  const audit = new ScriptScope({ auditMissing });
  for (const item of scripts.keys()) audit.add(item.body);

  const blocked = blockedUnits(ordered);
  const positions = new Map<string, number>();
  for (const [name, unit] of available) {
    const node = unit.path?.node;
    if (!node || node.end == null || blocked.has(unit)) continue;
    if (unit.setter === name) continue;
    positions.set(name, node.end);
  }
  const readSite = referenceReader(positions, new Set(audit.states.keys()));
  const units = describeUnits(ordered, blocked);
  const hold = ordered.find(unit => blocked.has(unit) && !localDeclaration(unit, auditMissing));
  const byStatement = new Map<t.Statement, DependencyIssue>();
  for (const unit of ordered) {
    if (!blocked.has(unit)) continue;
    const missing: string[] = [];
    let firstUnavailable: t.Identifier | undefined;
    let rootCause: t.Identifier | undefined;
    for (const [name, { provider, site }] of unit.reads) {
      if (!provider) rootCause ??= site;
      if (!provider || blocked.has(provider)) {
        firstUnavailable ??= site;
        missing.push(name);
      }
    }
    const site = rootCause ?? firstUnavailable;
    if (!site) continue;
    const kind = rootCause ? 'missing' : 'blocked';
    let issue = byStatement.get(unit.statement);
    if (!issue) issue = statementIssue(unit.statement, site, kind, source, protocol);
    else if (kind === 'missing' && issue.kind === 'blocked') {
      issue.kind = kind;
      if (site.loc) {
        issue.line = site.loc.start.line;
        issue.column = site.loc.start.column + 1;
      }
    }
    issue.missing = [...new Set([...issue.missing, ...missing])];
    // 保留每个实际读取位置。依赖边仍可按名称去重，受阻的下游不生成新目标。
    for (const path of unit.unresolved ?? []) (issue.sites ??= []).push(readSite(path, unit.statement));
    issue.provides.push(...unit.provides);
    issue.reads = [...new Set([...issue.reads, ...unit.reads.keys()])];
    byStatement.set(unit.statement, issue);
  }

  issues.push(...byStatement.values());
  issues.sort((left, right) => left.start - right.start);
  if (hold) {
    // 不把可能依赖副作用的语句交给编译器。定位与修复仍使用本次审计的原文。
    const node = hold.path!.node;
    const position = (t.isVariableDeclarator(node) ? node.init : node)?.loc?.start ?? node.loc?.start;
    const conflict = new CompileError('compile', position?.line ?? 1,
      '无法安全隔离可能改写其他计算的代码', position && position.column + 1, { code: 'compile.unsafe-isolation' });
    const states = normalizeProgramStates(Object.fromEntries(audit.states));
    if (!states) throw new CompileLimitError('compile', conflict.line, '状态初值超出数据上限', conflict.column);
    return { items: [], issues, units, discardedChecks: audit.visitedNodes, conflict: { error: conflict, states } };
  }

  const retained = new ScriptScope();
  const clean = items.map(item => {
    if (item.kind !== 'script') return item;
    const units = scripts.get(item);
    if (!units) return item;
    const script = removeBlocked(item, units, blocked);
    retained.add(script.body);
    return script;
  });
  return { items: clean, issues, units, discardedChecks: audit.visitedNodes - retained.visitedNodes };
}
