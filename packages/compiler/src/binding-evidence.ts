import * as t from '@babel/types';
import { isDeepStrictEqual } from 'node:util';
import { componentMetadata, isChoiceOptions, matchesControlledState, type UINode } from '@iui/protocol';
import { resolveControlEvent, type ControlKind, type ControlRead } from './control-binding';
import { CompileError, CompileLimitError } from './diagnostic';
import type { EventEffects } from './event-effects';
import { attributeExpression, checkExpressionBudget, literal, literalAttribute } from './expression-rules';
import { auditNative } from './native-policy';
import type { UnitState } from './unit-syntax';

type Context = {
  names: ReadonlySet<string>;
  effects?: EventEffects;
  states: ReadonlyMap<string, UnitState>;
  readControl?: (expression: t.Expression, kind: ControlKind) => ControlRead | undefined;
};

// 一条错误不能证明其他属性正确。分别用正常编译规则取证，未知或不完整的字段留给模型。
// 只读证明不会为原片段增加读写权限，候选还要重新编译并通过隔离试算。
function prove<T>(check: () => T): T | undefined {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof CompileError) || error instanceof CompileLimitError) throw error;
  }
}

export function controlBindings(node: t.JSXElement, type: UINode['type'], env: Context,
  setters: ReadonlyMap<string, string>, original: boolean) {
  const { control, jsxFields } = componentMetadata[type];
  if (!control) return;
  const change = control.event === 'onChange';
  const value = change ? attributeExpression(node, control.prop) : undefined;
  const handler = attributeExpression(node, control.event);
  const bindings = new Map<string, t.Expression>();
  const direct = t.isIdentifier(value) ? env.states.get(value.name) : undefined;
  const initial = value && !direct ? literal(value) : undefined;
  const options = jsxFields.options?.kind === 'option[]' ? attributeExpression(node, 'options') : undefined;
  if (!original) {
    // 候选保留所有字段，供原文的只读条件逐项比对。完整正确性由常规编译器判断。
    if (change && value) bindings.set(control.prop, value);
    if (handler) bindings.set(control.event, handler);
    if (options) bindings.set('options', options);
    const projection = !direct && initial === undefined ? value : undefined;
    return { event: control.event, state: direct?.name, projection, setup: false, bindings, missingRead: false };
  }

  let checked = 0;
  function audit(expr: t.Expression, writes?: Set<string>) {
    auditNative([t.expressionStatement(expr)], {
      names: env.names, effects: env.effects, setters, writes, check: (current, depth) => checkExpressionBudget(current, depth, ++checked),
    });
  }

  const read = change && value && initial === undefined ? prove(() => {
    audit(value);
    return env.readControl?.(value, control.kind);
  }) : undefined;
  const projection = read && !('directState' in read) ? value : undefined;
  let state = read && 'directState' in read ? read.directState : undefined;
  if (change && value && read) bindings.set(control.prop, value);

  // 现有 setter 和完全相同的初值能证明状态归属，但原常量本身仍需替换成状态读取。
  if (change && initial !== undefined && t.isIdentifier(handler)) {
    const owner = setters.get(handler.name);
    const entry = owner && env.states.get(owner);
    if (entry && matchesControlledState(entry.initial, control.kind) && isDeepStrictEqual(entry.initial, initial)) {
      state = entry.name;
    }
  }
  const setup = change && !state && (!value || initial !== undefined);
  const eventRead = read ?? (state ? { directState: state } : undefined);
  if (handler && (!change || eventRead) && prove(() => resolveControlEvent(handler, eventRead, setters, audit, env.effects))) {
    bindings.set(control.event, handler);
  }

  // 选项映射有独立的归属检查，不能借通用单元修复改写已有标识。
  if (options && prove(() => {
    audit(options);
    const choices = literalAttribute(options, jsxFields.options);
    return choices === undefined || isChoiceOptions(choices);
  })) bindings.set('options', options);
  const missingRead = t.isIdentifier(value) && !env.names.has(value.name) && t.isIdentifier(handler);
  return { event: control.event, state, projection, setup, bindings, missingRead };
}
