import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { CompileError } from './diagnostic';

// 只需要声明位置和已经解析的依赖边，不持有编译器或修复会话。
type Unit = {
  path?: NodePath;
  reads: ReadonlyMap<string, { provider?: Unit }>;
};
type Execution = { path: NodePath; unit: Unit };
type WriteTarget = t.Identifier | t.MemberExpression | t.OptionalMemberExpression;

function resolveBinding(site: NodePath, unit: Unit, name: string) {
  const provider = unit.reads.get(name)?.provider;
  const existing = provider?.path?.scope.getBinding(name);
  const binding = site.scope.getBinding(name) ?? existing;
  return { binding, unit: provider && binding === existing ? provider : unit };
}

function knownCallable(callee: NodePath, unit: Unit): Execution | undefined {
  if (callee.isFunction()) return { path: callee, unit };
  if (!callee.isIdentifier()) return;
  const resolved = resolveBinding(callee, unit, callee.node.name);
  const binding = resolved.binding;
  if (!binding?.constant) return;
  const path = binding.path.isVariableDeclarator() ? binding.path.get('init') : binding.path;
  if (path.isFunction()) return { path, unit: resolved.unit };
}

function visitWriteTargets(target: t.Node, inspect: (target: WriteTarget) => void): void {
  if (t.isIdentifier(target) || t.isMemberExpression(target) || t.isOptionalMemberExpression(target)) inspect(target);
  else if (t.isObjectPattern(target)) {
    for (const property of target.properties) visitWriteTargets(t.isObjectProperty(property) ? property.value : property.argument, inspect);
  } else if (t.isArrayPattern(target)) {
    for (const element of target.elements) if (element) visitWriteTargets(element, inspect);
  } else if (t.isRestElement(target)) visitWriteTargets(target.argument, inspect);
  else if (t.isAssignmentPattern(target)) visitWriteTargets(target.left, inspect);
  else if (t.isVariableDeclaration(target)) {
    for (const declaration of target.declarations) visitWriteTargets(declaration.id, inspect);
  }
}

function visitEffects(execution: NodePath, operations: {
  write: (target: WriteTarget, site: NodePath) => void;
  call: (path: NodePath<t.CallExpression | t.OptionalCallExpression>) => void;
  construct: (path: NodePath<t.NewExpression>) => void;
  tag: (path: NodePath<t.TaggedTemplateExpression>) => void;
}) {
  function write(target: t.Node, site: NodePath) {
    visitWriteTargets(target, value => operations.write(value, site));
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
      if (path.isCallExpression() || path.isOptionalCallExpression()) operations.call(path);
    },
    NewExpression: operations.construct,
    TaggedTemplateExpression: operations.tag,
  });
}

function belongsToExistingData(binding: Binding | undefined, dropped: ReadonlySet<t.Node>): boolean {
  if (!binding?.scope.path.isProgram()) return false;
  for (let owner: NodePath | null = binding.path; owner; owner = owner.parentPath) {
    if (dropped.has(owner.node)) return false;
  }
  return true;
}

function writesExistingData(target: WriteTarget, site: NodePath, unit: Unit, dropped: ReadonlySet<t.Node>): boolean {
  if (t.isIdentifier(target)) return belongsToExistingData(resolveBinding(site, unit, target.name).binding, dropped);
  let object = target.object;
  while (t.isMemberExpression(object) || t.isOptionalMemberExpression(object)) object = object.object;
  if (!t.isIdentifier(object)) return false;

  // 只跟随可证实的常量别名，不猜测参数、调用返回值或对象子属性的别名。
  let resolved = resolveBinding(site, unit, object.name);
  const seen = new Set<Binding>();
  while (resolved.binding) {
    const { binding } = resolved;
    if (belongsToExistingData(binding, dropped)) return true;
    if (seen.has(binding) || binding.kind !== 'const' || !binding.constant ||
        !binding.path.isVariableDeclarator() || !t.isIdentifier(binding.path.node.id)) return false;
    seen.add(binding);
    const init = binding.path.get('init');
    if (!init.isIdentifier()) return false;
    resolved = resolveBinding(init, resolved.unit, init.node.name);
  }
  return false;
}

function localWrite(target: WriteTarget, site: NodePath, execution: NodePath, dropped: ReadonlySet<t.Node>) {
  if (t.isIdentifier(target)) {
    const binding = site.scope.getBinding(target.name);
    for (let owner = binding?.path; owner; owner = owner.parentPath ?? undefined) {
      if (owner === execution || (dropped.has(owner.node) && !owner.isFunctionDeclaration())) return true;
    }
  }
  return false;
}

type Isolation = { calls: t.Node[]; conflict?: t.Node };

/**
 * 一次 Babel 遍历收集两种判断所需的事实。隔离只跟踪缺名时仍可能发生的调用。
 * 恢复还要沿原先会中断的调用追踪明确的外部写入。未知方法的行为交给原生引擎。
 */
export function analyzeDependencyEffects(blocked: ReadonlySet<Unit>, auditMissing: ReadonlySet<t.Identifier>) {
  const dropped = new Set<t.Node>();
  const pending: Execution[] = [];
  for (const unit of blocked) {
    const path = unit.path!;
    dropped.add(path.node);
    if (!path.isFunctionDeclaration()) pending.push({ path, unit });
  }
  const roots = pending.map(({ path }) => path.node);
  const isolation = new Map<t.Node, Isolation>();
  const callers = new Map<t.Node, Set<t.Node>>();
  const activationWrites = new Set<t.Node>();

  // 构造静态对象和数组时会先读取元素。不能沿着短路分支或延迟回调作此推断。
  function requiresMissingRead(value: t.Node | null): boolean {
    if (t.isIdentifier(value)) return auditMissing.has(value);
    if (t.isArrayExpression(value)) return value.elements.some(requiresMissingRead);
    if (t.isObjectExpression(value)) return value.properties.some(property =>
      t.isObjectProperty(property) && !property.computed && requiresMissingRead(property.value));
    return false;
  }

  while (pending.length) {
    const { path: execution, unit } = pending.pop()!;
    const node = execution.node;
    if (isolation.has(node)) continue;
    const original: Isolation = { calls: [] };
    isolation.set(node, original);

    function follow(callee: NodePath) {
      const callable = knownCallable(callee, unit);
      if (!callable) return;
      const target = callable.path.node;
      const dependents = callers.get(target) ?? new Set<t.Node>();
      dependents.add(node);
      callers.set(target, dependents);
      pending.push(callable);
      return target;
    }

    visitEffects(execution, {
      write(target, site) {
        if (!activationWrites.has(node) && writesExistingData(target, site, unit, dropped)) activationWrites.add(node);
        if (!localWrite(target, site, execution, dropped)) original.conflict ??= target;
      },
      call(path) {
        const target = follow(path.get('callee'));
        if (path.node.arguments.some(requiresMissingRead)) return;
        if (target) original.calls.push(target);
        else original.conflict ??= path.node;
      },
      construct(path) {
        follow(path.get('callee'));
        if (!path.node.arguments.some(requiresMissingRead)) original.conflict ??= path.node;
      },
      tag(path) {
        follow(path.get('tag'));
        original.conflict ??= path.node;
      },
    });
  }

  // Set 遍历会继续处理新加入的调用者，递归与共享函数不需要重复扫描。
  for (const node of activationWrites) for (const caller of callers.get(node) ?? []) activationWrites.add(caller);
  const checked = new Set<t.Node>();
  while (roots.length) {
    const node = roots.pop()!;
    if (checked.has(node)) continue;
    checked.add(node);
    const { conflict, calls } = isolation.get(node)!;
    if (conflict) {
      const start = conflict.loc?.start;
      const error = new CompileError('compile', start?.line ?? 1,
        '无法安全隔离可能改写其他计算的代码', start && start.column + 1);
      return { activationWrites, conflict: error };
    }
    roots.push(...calls);
  }
  return { activationWrites };
}
