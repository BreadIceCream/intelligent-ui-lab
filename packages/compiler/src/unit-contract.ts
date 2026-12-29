import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { isDeepStrictEqual } from 'node:util';
import { componentMetadata, type UINode } from '@iui/protocol';
import { CompileError } from './diagnostic';
import { checkEventCallback, checkExpressionBudget, literal } from './expression-rules';
import { auditNative, deniedNativeReferences, nativeGlobals } from './native-policy';
import { allowedName, type UnitState } from './unit-syntax';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

export function unitNames(body: t.Statement[]) {
  const declared: string[] = [];
  const free: string[] = [];
  visit(t.file(t.program(body)), {
    Program(path) {
      declared.push(...Object.keys(path.scope.bindings));
      free.push(...Object.keys(path.scope.globals));
      path.stop();
    },
  });
  return { declared, free };
}

export type UnitEnvironment = {
  names: ReadonlySet<string>;
  states: ReadonlyMap<string, UnitState>;
  scalars: ReadonlySet<string>;
  missing?: ReadonlySet<string>;
};

type UnitControl = {
  type: UINode['type'];
  event: 'onChange' | 'onClick';
  state?: string;
  setup: boolean;
  writes: Set<string>;
  handler?: t.Expression;
  establishedHandler: boolean;
  gates: t.JSXAttribute[];
};

type Inspection = {
  components: Set<UINode['type']>;
  preserved: Map<UINode['type'], number>;
  text: Set<string>;
  reads: Set<string>;
  mentioned: Set<string>;
  hostActions: Array<{ type: 'Link' | 'CopyButton'; value?: t.Expression }>;
  controls: UnitControl[];
  reserved: { nodes: number; events: number };
  unnamedRoot: boolean;
  meaningful: boolean;
};

function component(node: t.JSXElement): UINode['type'] | undefined {
  const name = node.openingElement.name;
  if (t.isJSXIdentifier(name) && Object.hasOwn(componentMetadata, name.name)) return name.name as UINode['type'];
}

function attributeValue(attribute: t.JSXAttribute): t.Expression | undefined {
  const value = attribute.value;
  if (t.isStringLiteral(value)) return value;
  if (t.isJSXExpressionContainer(value) && t.isExpression(value.expression)) return value.expression;
}

function inspectControl(path: NodePath<t.JSXElement>, type: UINode['type'], env: UnitEnvironment, original: boolean) {
  const node = path.node;
  const control = componentMetadata[type].control;
  if (!control) return;
  const prop = control.event === 'onChange'
    ? node.openingElement.attributes.find(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: control.prop }))
    : undefined;
  const value = t.isJSXAttribute(prop) ? attributeValue(prop) : undefined;
  let state = t.isIdentifier(value) && env.states.has(value.name) ? value.name : undefined;
  const attribute = node.openingElement.attributes.find(attr =>
    t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: control.event }));
  const handler = t.isJSXAttribute(attribute) ? attributeValue(attribute) : undefined;
  const initial = value && !state ? literal(value) : undefined;
  // 直接 setter 和原常量都指向同一个状态时，可以恢复已有读写对。任意回调不构成这项授权。
  if (original && control.event === 'onChange' && !state && initial !== undefined && t.isIdentifier(handler)) {
    const bound = [...env.states.values()].find(entry =>
      entry.setter === handler.name && isDeepStrictEqual(entry.initial, initial));
    state = bound?.name;
  }
  const setup = original && control.event === 'onChange' && !state && (!value || initial !== undefined);
  // 不能让修复把原控件藏进新条件或改成禁用，从而略过交互复核。
  const gates: t.JSXAttribute[] = [];
  for (const parent of path.getAncestry()) {
    if (!parent.isJSXElement()) continue;
    for (const attr of parent.node.openingElement.attributes) {
      if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) continue;
      if (attr.name.name === 'when' || (parent === path && attr.name.name === 'disabled' &&
          !t.isBooleanLiteral(attributeValue(attr) ?? null, { value: false }))) gates.push(attr);
    }
  }
  let establishedHandler = false;
  if (t.isIdentifier(handler)) {
    establishedHandler = !!state && env.states.get(state)?.setter === handler.name;
  } else if (handler) {
    try {
      checkEventCallback(handler, control.event === 'onChange');
      establishedHandler = true;
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
    }
  }
  return { type, event: control.event, state, setup, writes: new Set<string>(), handler, establishedHandler, gates } satisfies UnitControl;
}

function staticDecoration(node: t.JSXElement, type: UINode['type']): boolean {
  const { jsxFields, allowDecorative, control } = componentMetadata[type];
  if (!allowDecorative || control || node.children.some(child =>
    t.isJSXText(child) ? !!child.value.trim() : !t.isJSXExpressionContainer(child) || !t.isJSXEmptyExpression(child.expression))) return false;
  return node.openingElement.attributes.every(attribute => {
    if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name) ||
        !Object.hasOwn(jsxFields, attribute.name.name)) return false;
    const field = jsxFields[attribute.name.name];
    const expression = attributeValue(attribute);
    if (!expression) return attribute.value === null && field.kind === 'boolean';
    const value = literal(expression);
    if (value === undefined) return false;
    return !field.preserveText || (typeof value === 'string' && !value.trim());
  });
}

function enabledEvent(path: NodePath, hosts: ReadonlyMap<t.JSXElement, UnitControl>) {
  const attribute = path.findParent(parent => parent.isJSXAttribute());
  const host = attribute?.parentPath?.parentPath;
  if (!attribute?.isJSXAttribute() || !host?.isJSXElement()) return;
  const control = hosts.get(host.node);
  if (control && t.isJSXIdentifier(attribute.node.name, { name: control.event })) return control;
}

function nativeBinding(path: NodePath): boolean {
  return path.isIdentifier() && nativeGlobals.has(path.node.name) && !path.scope.getBinding(path.node.name);
}

function member(path: NodePath): path is NodePath<t.MemberExpression | t.OptionalMemberExpression> {
  return path.isMemberExpression() || path.isOptionalMemberExpression();
}

function dynamicMember({ computed, property }: t.MemberExpression | t.OptionalMemberExpression): boolean {
  return computed && !t.isStringLiteral(property) && !t.isNumericLiteral(property) &&
    !(t.isTemplateLiteral(property) && !property.expressions.length);
}

function invocation(path: NodePath<t.Node | null | undefined>): path is NodePath<t.CallExpression | t.OptionalCallExpression | t.NewExpression> {
  return path.isCallExpression() || path.isOptionalCallExpression() || path.isNewExpression();
}

function nativeCallee(path: NodePath): boolean {
  return nativeBinding(path) || (member(path) && nativeBinding(path.get('object')));
}

// 未审计的外部对象和代码不能经过调用、别名或写入成为可修改的值。
// 原生调用不依赖方法名。它可以处理本地构造的值、标量和在该片段内复核的回调。
function effectBoundary(env: UnitEnvironment, setters: ReadonlyMap<string, string>) {
  function external(path: NodePath<t.Node | null | undefined>, aliases = new Set<t.Node>()): boolean {
    if (aliases.size >= 64) return true;
    if (path.isIdentifier()) {
      const { name } = path.node;
      const binding = path.scope.getBinding(name);
      if (!binding) {
        if (nativeBinding(path)) {
          const value = Object.getOwnPropertyDescriptor(globalThis, name)?.value;
          return typeof value === 'object' || typeof value === 'function';
        }
        return setters.has(name) || (!env.scalars.has(name) && !env.missing?.has(name));
      }
      if (!binding.constant || aliases.has(binding.path.node)) return true;
      if (binding.kind === 'param') return false;
      const nested = new Set(aliases).add(binding.path.node);
      return external(binding.path.isVariableDeclarator() ? binding.path.get('init') : binding.path, nested);
    }
    if (!path.node || path.isLiteral() || path.isUnaryExpression() || path.isBinaryExpression() ||
        path.isTemplateLiteral()) return false;
    if ((path.isMemberExpression() || path.isOptionalMemberExpression()) && dynamicMember(path.node)) return true;
    if (invocation(path)) {
      return (!nativeCallee(path.get('callee')) && external(path.get('callee'), aliases)) ||
        path.get('arguments').some(argument => external(argument, aliases));
    }
    let found = false;
    path.traverse({
      ReferencedIdentifier(reference) {
        if (!reference.isIdentifier()) return;
        // 已知安全的内建调用会在其自身节点上检查参数。
        const parent = reference.parentPath;
        if ((invocation(parent) && reference.key === 'callee' && nativeBinding(reference)) ||
            (member(parent) && reference.key === 'object' && nativeBinding(reference) &&
              invocation(parent.parentPath) && parent.key === 'callee')) return;
        if (external(reference, aliases)) {
          found = true;
          reference.stop();
        }
      },
    });
    return found;
  }

  function targetOutside(path: NodePath): boolean {
    if (member(path)) return external(path.get('object'));
    if (path.isIdentifier()) return !path.scope.getBinding(path.node.name);
    let found = false;
    path.traverse({
      'MemberExpression|OptionalMemberExpression'(access) {
        if (member(access) && external(access.get('object'))) found = true;
      },
    });
    return found;
  }

  return (path: NodePath): boolean => {
    if (member(path) && dynamicMember(path.node) &&
        ((invocation(path.parentPath) && path.key === 'callee') || nativeBinding(path.get('object')))) return false;
    if (invocation(path)) {
      const callee = path.get('callee');
      if (callee.isIdentifier() && !callee.scope.getBinding(callee.node.name) && setters.has(callee.node.name)) return true;
      if (!nativeCallee(callee) && external(member(callee) ? callee.get('object') : callee)) return false;
      return !path.get('arguments').some(argument => external(argument));
    }
    if (path.isTaggedTemplateExpression()) return !external(path.get('tag')) && !external(path.get('quasi'));
    if (path.isAssignmentExpression()) {
      return !targetOutside(path.get('left')) && (!member(path.get('left')) || !external(path.get('right')));
    }
    if (path.isUpdateExpression()) return !targetOutside(path.get('argument'));
    if (path.isUnaryExpression() && path.node.operator === 'delete') return !targetOutside(path.get('argument'));
    if (path.isForInStatement()) return !targetOutside(path.get('left'));
    if (path.isForOfStatement()) return !targetOutside(path.get('left'));
    return true;
  };
}

function safeLink(value: t.Expression | undefined) {
  if (!t.isStringLiteral(value)) return !value;
  const authority = /^https:\/\/([^/?#]+)/iu.exec(value.value)?.[1];
  if (!authority || authority.includes('@') || /[\s\\\p{Cc}]/u.test(value.value)) return false;
  try {
    return !!new URL(value.value).hostname;
  } catch {
    return false;
  }
}

/** Babel 负责词法绑定。修复授权只允许可确定的读、纯操作和目标内显式事件写。 */
export function inspectUnit(node: t.JSXElement | t.Expression, env: UnitEnvironment, original: boolean): Inspection | undefined {
  const result: Inspection = {
    components: new Set(), preserved: new Map(), text: new Set(), reads: new Set(), mentioned: new Set(),
    hostActions: [], controls: [], reserved: { nodes: 0, events: 0 },
    unnamedRoot: t.isJSXElement(node) && !component(node), meaningful: false,
  };
  const hosts = new Map<t.JSXElement, UnitControl>();
  const setters = new Map([...env.states.values()].map(state => [state.setter, state.name]));
  const events = new Map<t.Expression, { writes: Set<string>; directState?: string }>();
  const missing = new Set<t.Identifier>();
  const permitsEffects = effectBoundary(env, setters);
  const body = [t.expressionStatement(node)];
  let allowed = true;
  let checked = 0;
  function addText(value: string) {
    const text = value.trim().replace(/\s+/gu, ' ');
    if (text) {
      result.text.add(text);
      result.meaningful = true;
    }
  }
  try {
    visit(t.file(t.program(body)), {
      enter(path) {
        checkExpressionBudget(path.node, path.getAncestry().length, ++checked);
        if (!permitsEffects(path)) allowed = false;
        if (!allowed) path.stop();
      },
      JSXElement(path) {
        const current = path.node;
        const type = component(current);
        const { name, attributes } = current.openingElement;
        if (!t.isJSXIdentifier(name) || (current !== node && !path.parentPath?.isJSXElement())) {
          allowed = false;
          path.stop();
          return;
        }
        result.reserved.nodes++;
        if (type) {
          result.components.add(type);
          const { container } = componentMetadata[type];
          const meaningful = !container && !staticDecoration(current, type);
          if (meaningful) result.meaningful = true;
          if ((!container && current === node) || meaningful) {
            result.preserved.set(type, (result.preserved.get(type) ?? 0) + 1);
          }
          const control = inspectControl(path, type, env, original);
          if (control) {
            hosts.set(current, control);
            result.controls.push(control);
            result.reserved.events++;
          }
        }
        const seen = new Set<string>();
        for (const attr of attributes) {
          if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name) || seen.has(attr.name.name) ||
              (type === 'Link' && attr.name.name === 'href' && !safeLink(attributeValue(attr)))) {
            allowed = false;
            path.stop();
            return;
          }
          seen.add(attr.name.name);
          const value = attributeValue(attr);
          const control = hosts.get(current);
          if (value && control?.event === attr.name.name) {
            const directState = original && t.isIdentifier(value) ? setters.get(value.name) : control.state;
            events.set(value, { writes: control.writes, directState });
          }
          if (t.isStringLiteral(value) && (!type || componentMetadata[type].jsxFields[attr.name.name]?.preserveText)) {
            addText(value.value);
          }
        }
        if (type === 'Link' || type === 'CopyButton') {
          const key = type === 'Link' ? 'href' : 'text';
          const action = attributes.find(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: key }));
          result.hostActions.push({ type, value: t.isJSXAttribute(action) ? attributeValue(action) : undefined });
        }
        if (!type && [...seen].some(key => /^on[A-Z]/u.test(key))) {
          allowed = false;
          path.stop();
        }
      },
      JSXText(path) { addText(path.node.value); },
      ReferencedIdentifier(path) {
        if (!path.isIdentifier()) return;
        const { name } = path.node;
        if (path.scope.getBinding(name)) return;
        const setter = setters.get(name);
        const control = enabledEvent(path, hosts);
        if (setter !== undefined) {
          const parent = path.parentPath;
          const direct = parent.isJSXExpressionContainer();
          const call = parent.isCallExpression() && path.key === 'callee' && parent.node.arguments.length === 1;
          if (control && (direct || call)) {
            control.writes.add(setter);
            result.mentioned.add(setter);
            return;
          }
        } else if (!deniedNativeReferences.has(name) && !name.startsWith('$iui')) {
          if (nativeGlobals.has(name)) return;
          if (env.missing?.has(name)) {
            missing.add(path.node);
            return;
          }
          if (allowedName(name) && env.names.has(name)) {
            result.mentioned.add(name);
            if (!(original && control?.setup)) result.reads.add(name);
            return;
          }
        }
        allowed = false;
        path.stop();
      },
    });
    if (!allowed) return;
    checked = 0;
    auditNative(body, {
      names: env.names, setters, events, view: () => {}, auditMissing: missing,
      check: (current, depth) => checkExpressionBudget(current, depth, ++checked),
    });
  } catch (error) {
    if (!(error instanceof CompileError || error instanceof RangeError)) throw error;
    return;
  }
  return result;
}

export function preservesUnit(original: Inspection, candidate: Inspection, added: ReadonlySet<string>): boolean {
  if ((original.unnamedRoot && !candidate.meaningful) ||
      [...original.reads].some(name => !candidate.reads.has(name)) ||
      [...original.text].some(text => !candidate.text.has(text)) ||
      original.hostActions.length !== candidate.hostActions.length ||
      original.controls.length !== candidate.controls.length) return false;
  function sameExpression(left?: t.Expression, right?: t.Expression) {
    return left && right ? t.isNodesEquivalent(left, right) : left === right;
  }
  if (original.hostActions.some(({ type, value }, index) => {
    const next = candidate.hostActions[index];
    return type !== next.type || !sameExpression(value, next.value);
  })) return false;
  for (const [type, count] of original.preserved) {
    if ((candidate.preserved.get(type) ?? 0) < count) return false;
  }
  const used = new Set<string>();
  for (const [index, control] of original.controls.entries()) {
    const next = candidate.controls[index];
    if (control.type !== next.type || control.gates.length !== next.gates.length ||
        control.gates.some((gate, i) => !t.isNodesEquivalent(gate, next.gates[i]))) return false;
    if (control.setup) {
      if (!next.state || !added.has(next.state) || used.has(next.state) ||
          !next.writes.has(next.state) || next.writes.size !== 1) return false;
      used.add(next.state);
    } else if (control.state !== next.state || (control.establishedHandler && !sameExpression(control.handler, next.handler)) ||
        control.writes.size !== next.writes.size ||
        [...next.writes].some(name => !control.writes.has(name))) return false;
  }
  return used.size === added.size;
}
