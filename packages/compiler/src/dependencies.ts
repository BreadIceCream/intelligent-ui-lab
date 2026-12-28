import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import { normalizeProgramStates, type ModelProtocol, type ProgramSnapshot } from '@iui/protocol';
import { CompileError, CompileLimitError } from './diagnostic';
import { ScriptScope } from './expression';
import { deniedNativeReferences, nativeGlobals } from './native-policy';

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
};

type Script = Extract<SourceItem, { kind: 'script' }>;
type Unit = {
  statement: t.Statement;
  path?: NodePath;
  provides: string[];
  reads: Map<string, { provider?: Unit; site: t.Identifier }>;
};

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
    const unit: Unit = { statement, provides: [], reads: new Map() };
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
    if (error instanceof RangeError) throw new CompileLimitError('compile', item.line, '计算语法最多允许 64 层嵌套');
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
  return {
    key: `script:${start}:${end}`, kind, line: position.line, column: position.column + 1,
    start, end, source: readStatement(source, protocol, start, end), missing: [], provides: [], reads: [],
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

// 审计已经通过，但无法证明裁掉部分语句后其余声明的计算结果仍然成立。
class IsolationConflict extends CompileError {}

function requireIndependentEffects(blocked: ReadonlySet<Unit>, auditMissing: ReadonlySet<t.Identifier>): void {
  const dropped = new Set([...blocked].map(unit => unit.path!.node));
  const checked = new Set<t.Node>();
  const pending: { path: NodePath; unit: Unit }[] = [];
  for (const unit of blocked) {
    if (!unit.path!.isFunctionDeclaration()) pending.push({ path: unit.path!, unit });
  }

  function fail(node: t.Node): never {
    const start = node.loc?.start;
    throw new IsolationConflict('compile', start?.line ?? 1, '无法安全隔离可能改写其他计算的代码', start && start.column + 1);
  }

  function hasMissingArgument(args: readonly t.Node[]): boolean {
    return args.some(arg => t.isIdentifier(arg) && auditMissing.has(arg));
  }

  while (pending.length) {
    const { path: execution, unit } = pending.pop()!;
    if (checked.has(execution.node)) continue;
    checked.add(execution.node);

    function write(target: t.Node, site: NodePath): void {
      if (t.isIdentifier(target)) {
        const binding = site.scope.getBinding(target.name);
        for (let owner = binding?.path; owner; owner = owner.parentPath ?? undefined) {
          if (owner === execution || (dropped.has(owner.node) && !owner.isFunctionDeclaration())) return;
        }
        fail(target);
      } else if (t.isMemberExpression(target) || t.isOptionalMemberExpression(target)) fail(target);
      else if (t.isObjectPattern(target)) {
        for (const property of target.properties) write(t.isObjectProperty(property) ? property.value : property.argument, site);
      } else if (t.isArrayPattern(target)) {
        for (const element of target.elements) if (element) write(element, site);
      } else if (t.isRestElement(target)) write(target.argument, site);
      else if (t.isAssignmentPattern(target)) write(target.left, site);
      else if (t.isVariableDeclaration(target)) {
        for (const declaration of target.declarations) write(declaration.id, site);
      }
    }

    if (execution.isVariableDeclarator() && execution.node.init) write(execution.node.id, execution);
    execution.traverse({
      Function(path) { path.skip(); },
      VariableDeclarator(path) { if (path.node.init) write(path.node.id, path); },
      AssignmentExpression(path) { write(path.node.left, path); },
      UpdateExpression(path) { write(path.node.argument, path); },
      'ForInStatement|ForOfStatement'(path) {
        if (path.isForInStatement() || path.isForOfStatement()) write(path.node.left, path);
      },
      UnaryExpression(path) { if (path.node.operator === 'delete') write(path.node.argument, path); },
      'CallExpression|OptionalCallExpression'(path) {
        if (!path.isCallExpression() && !path.isOptionalCallExpression()) return;
        // 无绑定的直接实参会在调用前报错。仍继续遍历接收者和其他实参内的副作用。
        if (hasMissingArgument(path.node.arguments)) return;
        const callee = path.get('callee') as NodePath;
        let callable: NodePath | undefined = callee;
        let owner = unit;
        if (callee.isIdentifier()) {
          const name = callee.node.name;
          const provider = unit.reads.get(name)?.provider;
          const existing = provider?.path?.scope.getBinding(name);
          const binding = callee.scope.getBinding(name) ?? existing;
          callable = binding?.constant ? binding.path : undefined;
          if (provider && binding === existing) owner = provider;
          if (callable?.isVariableDeclarator()) {
            const init = callable.get('init');
            callable = init.isFunction() ? init : undefined;
          }
        }
        // 只跟进能确定目标的函数。未知调用可能通过别名改变保留的结果。
        if (!callable?.isFunction()) fail(path.node);
        pending.push({ path: callable, unit: owner });
      },
      NewExpression(path) {
        if (!hasMissingArgument(path.node.arguments)) fail(path.node);
      },
      TaggedTemplateExpression(path) { fail(path.node); },
    });
  }
}

export function isolateDependencies(items: SourceItem[], source: string, protocol: ModelProtocol): {
  items: SourceItem[]; issues: DependencyIssue[]; discardedChecks: number;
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

  if (!auditMissing.size) return { items, issues, discardedChecks: 0 };

  // 以同一权限编译器审计完整脚本，再丢弃审计生成的程序。
  const audit = new ScriptScope({ auditMissing });
  for (const item of scripts.keys()) audit.add(item.body);

  const blocked = blockedUnits(ordered);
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
    issue.provides.push(...unit.provides);
    issue.reads = [...new Set([...issue.reads, ...unit.reads.keys()])];
    byStatement.set(unit.statement, issue);
  }

  issues.push(...byStatement.values());
  issues.sort((left, right) => left.start - right.start);
  try {
    requireIndependentEffects(blocked, auditMissing);
  } catch (error) {
    if (!(error instanceof IsolationConflict)) throw error;
    // 不把可能依赖副作用的语句交给编译器。定位与修复仍使用本次审计的原文。
    const states = normalizeProgramStates(Object.fromEntries(audit.states));
    if (!states) throw new CompileLimitError('compile', error.line, '状态初值超出数据上限', error.column);
    return { items: [], issues, discardedChecks: audit.visitedNodes, conflict: { error, states } };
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
  return { items: clean, issues, discardedChecks: audit.visitedNodes - retained.visitedNodes };
}
