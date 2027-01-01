import traverse, { type Binding } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceFault, SourceItem } from '@iui/parser';
import type { StateValue } from '@iui/protocol';
import { controlReader, type ControlKind } from './control-binding';
import type { DependencyIssue } from './dependencies';
import type { EventEffects } from './event-effects';
import { inspectExpressionPath } from './native-policy';
import { allowedName, readUnitDeclaration, readUnitState, type UnitState } from './unit-syntax';
import { viewReadPath, type ViewContext } from './view-recovery';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

export function unitNames(body: t.Statement[]) {
  let bindings: Readonly<Record<string, Binding>> = {};
  const free: string[] = [];
  visit(t.file(t.program(body)), {
    Program(path) {
      bindings = path.scope.bindings;
      free.push(...Object.keys(path.scope.globals));
      path.stop();
    },
  });
  return { bindings, free };
}

type IndexedBinding = { name: string; end: number; scalar?: boolean; state?: UnitState };

// 全部程序级词法绑定都可成为读取依赖。只有用 useState 声明的写入口才赋予状态身份。
export function repairScope(items: readonly SourceItem[], issues: readonly DependencyIssue[], verified?: EventEffects) {
  const occupied = new Set<string>();
  const unavailable = new Set(issues.flatMap(issue => issue.provides));
  const definitions = new Map<string, Binding>();
  const initial = new Map<string, StateValue>();
  const entries: IndexedBinding[] = [];
  for (const item of items) {
    if (item.kind !== 'script' || !item.body.length) continue;
    const { bindings } = unitNames(item.body);
    for (const [name, binding] of Object.entries(bindings)) {
      occupied.add(name);
      const node = binding.path.node;
      const end = node.end;
      if (end == null || unavailable.has(name)) continue;
      definitions.set(name, binding);
      if (!allowedName(name)) continue;
      const init = t.isVariableDeclarator(node) ? node.init : undefined;
      if (t.isVariableDeclarator(node) && t.isCallExpression(init) && t.isIdentifier(init.callee, { name: 'useState' })) {
        const state = readUnitState(node);
        if (!state || name !== state.name || unavailable.has(state.setter)) continue;
        entries.push({ name, end, state, scalar: typeof state.initial !== 'object' });
        initial.set(name, state.initial);
        continue;
      }
      // 可被读取并不意味着可作为无副作用的标量传给外部调用。
      const scalar = binding.constant && t.isVariableDeclarator(node) && t.isIdentifier(node.id) &&
        (t.isStringLiteral(init) || t.isNumericLiteral(init) || t.isBooleanLiteral(init) || t.isNullLiteral(init) ||
          t.isUnaryExpression(init) || t.isBinaryExpression(init) || t.isTemplateLiteral(init));
      entries.push({ name, end, scalar });
    }
  }
  for (const name of unavailable) occupied.add(name);
  const scriptFaults = items.flatMap(item => item.kind === 'script' && item.fault ? [item.fault] : []);
  const recoverableDeclarations = new Map<SourceFault, NonNullable<ReturnType<typeof readUnitDeclaration>>['declarations'][0]>();
  const conflictingDeclarations = new Set<string>();
  for (const fault of scriptFaults) {
    if (fault.kind !== 'js') continue;
    const declaration = readUnitDeclaration(fault.content, true)?.declarations[0];
    if (!declaration) continue;
    recoverableDeclarations.set(fault, declaration);
    const { name } = declaration.id;
    if (occupied.has(name)) conflictingDeclarations.add(name);
    occupied.add(name);
    unavailable.add(name);
  }

  // 尚未可执行的声明仍拥有其词法名称，下游不应把缺值当成可删除的无主引用。
  function awaitsDeclaration({ node, locals }: { node: t.JSXElement; locals?: ReadonlySet<string> }) {
    if (!unavailable.size) return false;
    let blocked = false;
    visit(t.file(t.program([t.expressionStatement(node)])), {
      ReferencedIdentifier(path) {
        if (!path.isIdentifier()) return;
        const { name } = path.node;
        if (unavailable.has(name) && !locals?.has(name) && !path.scope.getBinding(name)) {
          blocked = true;
          path.stop();
        }
      },
    });
    return blocked;
  }

  const read = controlReader(definitions, initial);
  function at(start: number, locals?: ReadonlySet<string>, view?: ViewContext) {
    const names = new Set<string>();
    const states = new Map<string, UnitState>();
    const scalars = new Set<string>();
    for (const { name, end, state, scalar } of entries) {
      if (end > start || locals?.has(name)) continue;
      names.add(name);
      if (state && !locals?.has(state.setter)) states.set(name, state);
      if (scalar) scalars.add(name);
    }
    if (locals) for (const name of locals) if (allowedName(name)) names.add(name);
    function readControl(value: t.Expression, kind: ControlKind) {
      if (!view) return inspectExpressionPath(value, path => read(path, kind));
      const path = viewReadPath(view, value);
      return path && read(path, kind);
    }
    const effects = verified && new Map([...verified].filter(([name]) => names.has(name) && !locals?.has(name)));
    return { names, states, scalars, readControl, effects };
  }
  return { occupied, at, awaitsDeclaration, scriptFaults, recoverableDeclarations, conflictingDeclarations };
}
