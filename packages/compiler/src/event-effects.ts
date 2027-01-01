import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { fail } from './expression-rules';

export type EventEffect = { writes: ReadonlySet<string>; arity: number };
export type EventEffects = ReadonlyMap<string, EventEffect>;
type Handler = { writes: Set<string>; change?: boolean };
type Helper = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;

function declaration(binding?: Binding): Helper | undefined {
  const node = binding?.path.node;
  if (t.isFunctionDeclaration(node)) return node;
  if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && binding?.kind === 'const' &&
      (t.isFunctionExpression(node.init) || t.isArrowFunctionExpression(node.init))) return node.init;
}

/** 只传播写权限，不解释函数体。引用按 Babel 的绑定身份匹配，同名局部变量不继承权限。 */
export function eventEffects(previous: EventEffects, events?: ReadonlyMap<t.Expression, Handler>, action?: Set<string>) {
  const calls = new Map<Helper, NodePath<t.Identifier>[]>();
  const pending: { path: NodePath<t.Identifier>; state: string; helper?: Helper; arity?: number }[] = [];
  const effects = new Map<Helper, Set<string>>();

  function reference(path: NodePath<t.Identifier>) {
    const binding = path.scope.getBinding(path.node.name);
    const helper = declaration(binding);
    if (helper) {
      const uses = calls.get(helper) ?? [];
      uses.push(path);
      calls.set(helper, uses);
    } else if (!binding) {
      const imported = previous.get(path.node.name);
      if (imported) for (const state of imported.writes) pending.push({ path, state, arity: imported.arity });
    }
  }

  function owner(path: NodePath): Helper | undefined {
    for (let p = path.parentPath; p; p = p.parentPath) {
      if (p.isJSXElement()) return;
      if (p.isFunctionDeclaration() && p.node.id) return p.node;
      if ((p.isFunctionExpression() || p.isArrowFunctionExpression()) && p.parentPath.isVariableDeclarator() &&
          t.isIdentifier(p.parentPath.node.id) && p.parentPath.parentPath.isVariableDeclaration({ kind: 'const' })) return p.node;
    }
  }

  function record(path: NodePath<t.Identifier>, state: string) {
    const fn = owner(path);
    if (!fn) fail(path.node, 'setter 只能由事件调用，不能用于普通计算或渲染');
    const writes = effects.get(fn) ?? new Set<string>();
    if (writes.has(state)) return;
    writes.add(state);
    effects.set(fn, writes);
    for (const use of calls.get(fn) ?? []) pending.push({ path: use, state, helper: fn, arity: fn.params.length });
  }

  function finish(bindings?: Readonly<Record<string, Binding>>) {
    for (let i = 0; i < pending.length; i++) {
      const { path, state, helper, arity } = pending[i];
      if (arity === undefined) { record(path, state); continue; }
      const binding = path.scope.getBinding(path.node.name);
      if (helper && (!binding?.constant || declaration(binding) !== helper)) fail(path.node, '不能改写事件函数绑定');
      const direct = events?.get(path.node);
      if (direct) {
        if (arity > (direct.change ? 1 : 0)) fail(path.node, '事件函数的参数数量与控件不匹配');
        direct.writes.add(state);
        continue;
      }
      if (!path.parentPath.isCallExpression() || path.key !== 'callee') {
        fail(path.node, '写入状态的函数只能绑定事件或在事件调用链中直接调用');
      }
      const handler = events && path.findParent(p => p.isExpression() && events.has(p.node));
      if (handler?.isExpression()) events!.get(handler.node)!.writes.add(state);
      else if (action) action.add(state);
      else record(path, state);
    }
    const exported = new Map<string, EventEffect>();
    for (const [name, binding] of Object.entries(bindings ?? {})) {
      const fn = declaration(binding);
      const writes = fn && effects.get(fn);
      if (!fn || !writes) continue;
      if (!binding.constant) fail(fn, '不能改写事件函数绑定');
      exported.set(name, { writes, arity: fn.params.length });
    }
    return exported;
  }

  return { reference, setter: (path: NodePath<t.Identifier>, state: string) => pending.push({ path, state }), finish };
}
