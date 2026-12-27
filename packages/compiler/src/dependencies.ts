import traverse from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import type { ModelProtocol } from '@iui/protocol';
import { CompileLimitError } from './diagnostic';
import { ScriptScope } from './expression';
import { mayAuditUnsupportedDataCall } from './expression-babel';

// Babel 7 的 CommonJS 入口在原生 ESM 与 Vite 中展开方式不同。
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;
const hostNames = new Set([
  'useState', '$event', 'globalThis', 'global', 'window', 'document', 'self', 'navigator', 'location',
  'history', 'screen', 'frames', 'opener', 'crypto', 'performance', 'localStorage', 'sessionStorage',
  'indexedDB', 'caches', 'console', 'process', 'require',
  'module', 'exports', '__dirname', '__filename', 'Buffer', 'Deno', 'Bun', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'Request', 'Response', 'Headers',
  'postMessage', 'importScripts', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask',
]);

export type DependencyIssue = {
  key: string;
  kind: 'syntax' | 'missing' | 'unsupported' | 'blocked';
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
  index: number;
  provides: string[];
  reads: Map<string, { provider?: Unit; site: t.Identifier }>;
};

function analyzeScript(
  item: Script, available: Map<string, Unit>, ordered: Unit[], auditMissing: Set<t.Identifier>,
  candidateCalls: Map<t.CallExpression, Unit>,
): Map<t.Node, Unit> {
  const units = new Map<t.Node, Unit>();
  function add(statement: t.Statement, node: t.Statement | t.VariableDeclarator, provides: string[]) {
    const unit: Unit = { statement, index: ordered.length, provides, reads: new Map() };
    units.set(node, unit);
    ordered.push(unit);
  }

  for (const statement of item.body) {
    if (t.isVariableDeclaration(statement)) {
      for (const declaration of statement.declarations) {
        add(statement, declaration, Object.keys(t.getBindingIdentifiers(declaration.id)));
      }
    } else {
      const names = t.isFunctionDeclaration(statement) && statement.id ? [statement.id.name] : [];
      add(statement, statement, names);
    }
  }

  let current: Unit | undefined;
  try {
    visit(t.file(t.program(item.body)), {
      enter({ node }) {
        current = units.get(node) ?? current;
      },
      exit({ node }) {
        if (units.has(node)) current = undefined;
      },
      CallExpression({ node }) {
        if (current && mayAuditUnsupportedDataCall(node)) candidateCalls.set(node, current);
      },
      ReferencedIdentifier(path) {
        if (!current || !t.isIdentifier(path.node)) return;
        const { name } = path.node;
        const binding = path.scope.getBinding(name);
        const provider = binding ? units.get(binding.path.node) : available.get(name);
        if (binding && !provider) return; // 函数形参或嵌套局部变量。
        if (!provider && (hostNames.has(name) || path.scope.hasBinding(name))) return;
        const earlier = provider && provider.index < current.index ? provider : undefined;
        if (!current.reads.has(name)) {
          current.reads.set(name, { provider: earlier, site: path.node });
        }
        if (!earlier) auditMissing.add(path.node);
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

export function isolateDependencies(items: SourceItem[], source: string, protocol: ModelProtocol): {
  items: SourceItem[]; issues: DependencyIssue[]; discardedChecks: number;
} {
  const issues: DependencyIssue[] = [];
  const available = new Map<string, Unit>();
  const ordered: Unit[] = [];
  const auditMissing = new Set<t.Identifier>();
  const candidateCalls = new Map<t.CallExpression, Unit>();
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
      scripts.set(item, analyzeScript(item, available, ordered, auditMissing, candidateCalls));
    }
  }

  if (!auditMissing.size && !candidateCalls.size) return { items, issues, discardedChecks: 0 };

  // 以同一权限编译器审计完整脚本，再丢弃审计生成的程序。
  const unsupported = new Map<Unit, t.Node>();
  const audit = new ScriptScope('babel', {
    auditMissing,
    auditUnsupported(node) {
      const unit = candidateCalls.get(node);
      if (!unit) throw new Error('缺少数据运算所属的脚本声明');
      const site = t.isMemberExpression(node.callee) ? node.callee.property : node;
      const earlier = unsupported.get(unit);
      if (!earlier || (site.start ?? Infinity) < (earlier.start ?? Infinity)) unsupported.set(unit, site);
    },
  });
  for (const item of scripts.keys()) audit.add(item.body);
  if (!auditMissing.size && !unsupported.size) return { items, issues, discardedChecks: 0 };

  const blocked = new Set<Unit>();
  const byStatement = new Map<t.Statement, DependencyIssue>();
  for (const unit of ordered) {
    const missing: string[] = [];
    const unsupportedSite = unsupported.get(unit);
    let firstUnavailable: t.Identifier | undefined;
    let rootCause: t.Identifier | undefined;
    for (const [name, { provider, site }] of unit.reads) {
      if (!provider) rootCause ??= site;
      if (!provider || blocked.has(provider)) {
        firstUnavailable ??= site;
        missing.push(name);
      }
    }
    const site = unsupportedSite ?? rootCause ?? firstUnavailable;
    if (!site) continue;
    blocked.add(unit);
    const kind = unsupportedSite ? 'unsupported' : rootCause ? 'missing' : 'blocked';
    let issue = byStatement.get(unit.statement);
    if (!issue) issue = statementIssue(unit.statement, site, kind, source, protocol);
    else if ((kind === 'unsupported' && issue.kind !== 'unsupported') || (kind === 'missing' && issue.kind === 'blocked')) {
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

  const retained = new ScriptScope();
  const clean = items.map(item => {
    if (item.kind !== 'script') return item;
    const units = scripts.get(item);
    if (!units) return item;
    const script = removeBlocked(item, units, blocked);
    retained.add(script.body);
    return script;
  });
  issues.push(...byStatement.values());
  issues.sort((left, right) => left.start - right.start);
  return { items: clean, issues, discardedChecks: audit.visitedNodes - retained.visitedNodes };
}
