import * as t from '@babel/types';
import { matchesControlledState, type ComponentDefinition, type StateValue } from '@iui/protocol';
import { fail } from './expression-rules';

export type ControlKind = Extract<ComponentDefinition['control'], { event: 'onChange' }>['kind'];

export function directControlRead(node: t.Identifier, initial: StateValue, kind: ControlKind) {
  if (!matchesControlledState(initial, kind)) fail(node, `控件直接读取的状态必须符合 ${kind} 类型`);
  return { directState: node.name };
}

// 裸 setter 没有值转换步骤，载荷类型由组件契约直接确定。其他表达式留给客体执行。
export function checkHandler(node: t.Expression, setters: ReadonlyMap<string, string>) {
  if (t.isCallExpression(node) && t.isIdentifier(node.callee) && setters.has(node.callee.name)) {
    fail(node, '事件需要函数，不能使用 setter 调用的返回值', undefined, { code: 'compile.event-binding' });
  }
}

export function checkSetterKind(node: t.Expression, initial: StateValue, kind?: ControlKind) {
  if (!kind || !matchesControlledState(initial, kind)) {
    fail(node, '直接 setter 必须匹配控件载荷类型', undefined, { code: 'compile.event-binding' });
  }
}
