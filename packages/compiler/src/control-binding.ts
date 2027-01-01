import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { matchesControlledState, type ComponentDefinition, type StateValue } from '@iui/protocol';
import { checkEventCallback, fail } from './expression-rules';
import type { EventEffects } from './event-effects';
import { nativeStateReader } from './native-policy';

export type ControlKind = Extract<ComponentDefinition['control'], { event: 'onChange' }>['kind'];
export type ControlRead = { directState: string } | {
  reads: ReadonlySet<string>;
  localInput: boolean;
  directWriteStates: ReadonlySet<string>;
};

export type ReadControl = (path: NodePath<t.Expression>, kind: ControlKind) => ControlRead;

export function directControlRead(node: t.Identifier, initial: StateValue, kind: ControlKind) {
  if (!matchesControlledState(initial, kind)) fail(node, `控件直接读取的状态必须符合 ${kind} 类型`);
  return { directState: node.name };
}

// 编译和局部审核共用相同的词法依赖。这里只确认直接绑定的类型，不预测 JS 求值结果。
export function controlReader(definitions: ReadonlyMap<string, Binding>, states: ReadonlyMap<string, StateValue>): ReadControl {
  const readStates = nativeStateReader(definitions, states);
  return (path, kind) => {
    if (path.isIdentifier() && states.has(path.node.name)) {
      const binding = path.scope.getBinding(path.node.name);
      if (!binding || binding === definitions.get(path.node.name)) {
        return directControlRead(path.node, states.get(path.node.name)!, kind);
      }
    }
    const { reads, localInput } = readStates(path);
    const directWriteStates = new Set([...reads].filter(name => matchesControlledState(states.get(name)!, kind)));
    return { reads, localInput, directWriteStates };
  };
}

export function acceptsSetter(read: ControlRead | undefined, state: string): boolean {
  return !!read && ('directState' in read ? read.directState === state : read.directWriteStates.has(state));
}

// 动态视图由 Babel 在实际词法环境收集写集合，静态表达式和只读绑定证明也复用这些约束。
export function checkControlWrites(node: t.Expression, read: ControlRead | undefined, writes: ReadonlySet<string>) {
  if (!writes.size) fail(node, '事件回调必须调用至少一个已声明的 setter');
  if (!read) return;
  if ('directState' in read) {
    if (!writes.has(read.directState)) fail(node, '事件回调必须写入控件绑定的状态');
  } else if (!read.localInput && [...writes].some(name => !read.reads.has(name))) {
    fail(node, '派生控件事件只能写入读值依赖的状态');
  }
}

export function resolveControlEvent(
  node: t.Expression, read: ControlRead | undefined, setters: ReadonlyMap<string, string>,
  audit: (callback: t.Expression, writes: Set<string>) => void,
  effects?: EventEffects,
) {
  const writes = new Set<string>();
  const helper = t.isIdentifier(node) && effects?.get(node.name);
  if (helper) {
    if (helper.arity > (read ? 1 : 0)) fail(node, '事件函数的参数数量与控件不匹配');
    for (const name of helper.writes) writes.add(name);
  } else if (t.isIdentifier(node)) {
    const state = setters.get(node.name);
    if (!state || !acceptsSetter(read, state)) fail(node, '直接 setter 必须对应控件绑定的状态');
    writes.add(state);
  } else {
    checkEventCallback(node, !!read);
    audit(node, writes);
  }
  checkControlWrites(node, read, writes);
  return writes;
}
