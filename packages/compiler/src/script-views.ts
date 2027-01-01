import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { fail } from './expression-rules';
import { isViewData } from './native-policy';

/** 只在可由动态槽调用的函数声明中接纳 JSX，跨块引用遵循普通脚本作用域。 */
export function scriptViews(body: readonly t.Statement[], previous: ReadonlySet<string>) {
  const functions = new Map<t.Node, t.Identifier>();
  for (const statement of body) {
    if (t.isFunctionDeclaration(statement) && statement.id) functions.set(statement, statement.id);
    if (!t.isVariableDeclaration(statement, { kind: 'const' })) continue;
    for (const { id, init } of statement.declarations) {
      if (t.isIdentifier(id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) {
        functions.set(init, id);
      }
    }
  }
  const candidates = new Set(Array.from(functions.values(), id => id.name));
  const references = new Map<string, NodePath<t.Identifier>[]>();
  const local = new Map<string, t.Identifier>();

  function owner(path: NodePath): t.Identifier | undefined {
    let child = path;
    for (let parent = path.parentPath; parent; parent = parent.parentPath) {
      const id = functions.get(parent.node);
      if (id && child.key === 'body') return id;
      child = parent;
    }
  }

  return {
    element(path: NodePath<t.JSXElement>) {
      const id = owner(path);
      if (!id) fail(path.node, '执行块中的 JSX 只能位于局部视图函数体内');
      local.set(id.name, id);
    },
    reference(path: NodePath<t.Identifier>) {
      const { name } = path.node;
      if (!candidates.has(name) && !previous.has(name)) return;
      const binding = path.scope.getBinding(name);
      if (binding ? !binding.scope.path.isProgram() : !previous.has(name)) return;
      const uses = references.get(name);
      if (uses) uses.push(path);
      else references.set(name, [path]);
    },
    names(bindings: Readonly<Record<string, Binding>> | undefined) {
      const active = new Set([...previous, ...local.keys()]);
      // 包装视图函数仍是视图的一部分，包括跨块调用和相互引用。
      for (const name of active) for (const path of references.get(name) ?? []) {
        const id = owner(path);
        if (!id || isViewData(path)) {
          fail(path.node, '视图函数只能在容器子表达式或局部视图函数中使用');
        }
        local.set(id.name, id);
        active.add(id.name);
      }
      for (const [name, id] of local) {
        const binding = bindings?.[name];
        if (binding && !binding.constant) {
          fail(binding.constantViolations[0]?.node ?? id, '不能修改视图函数绑定');
        }
      }
      return local.keys();
    },
  };
}
