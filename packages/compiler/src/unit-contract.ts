import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { componentMetadata, type RepairBlocker, type UINode } from '@iui/protocol';
import { controlBindings } from './binding-evidence';
import type { ControlKind, ControlRead } from './control-binding';
import { CompileError, CompileLimitError } from './diagnostic';
import { hasProtectedChoiceConflict } from './option-edits';
import type { EventEffects } from './event-effects';
import { attributeValue, checkExpressionBudget, literal } from './expression-rules';
import { auditNative, deniedNativeReferences, nativeGlobals } from './native-policy';
import { allowedName, type UnitState } from './unit-syntax';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

export type UnitEnvironment = {
  names: ReadonlySet<string>;
  effects?: EventEffects;
  states: ReadonlyMap<string, UnitState>;
  scalars: ReadonlySet<string>;
  missing?: ReadonlySet<string>;
  readControl?: (expression: t.Expression, kind: ControlKind) => ControlRead | undefined;
  originalControls?: readonly UnitControl[];
};

type UnitControl = {
  type: UINode['type'];
  event: 'onChange' | 'onClick';
  state?: string;
  projection?: t.Expression;
  setup: boolean;
  missingRead: boolean;
  writes: Set<string>;
  // 原单元只保留受保护的绑定，候选保存对应表达式供审核。
  bindings: Map<string, t.Expression>;
  gates: t.JSXAttribute[];
};

type Inspection = {
  components: Set<UINode['type']>;
  preserved: Map<UINode['type'], number>;
  text: Set<string>;
  reads: Set<string>;
  available: Set<string>;
  hostActions: Array<{ type: 'Link' | 'CopyButton'; value?: t.Expression }>;
  controls: UnitControl[];
  keys: t.Expression[];
  reserved: { nodes: number; events: number };
  unnamedRoot: boolean;
  meaningful: boolean;
};

function component(node: t.JSXElement): UINode['type'] | undefined {
  const name = node.openingElement.name;
  if (t.isJSXIdentifier(name) && Object.hasOwn(componentMetadata, name.name)) return name.name as UINode['type'];
}

function inspectControl(path: NodePath<t.JSXElement>, type: UINode['type'], env: UnitEnvironment, original: boolean,
  setters: ReadonlyMap<string, string>) {
  const control = controlBindings(path.node, type, env, setters, original);
  if (!control) return;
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
  return { type, ...control, writes: new Set<string>(), gates } satisfies UnitControl;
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
export function inspectUnit(
  node: t.JSXElement | t.Expression, env: UnitEnvironment, original: boolean,
  deny?: (reason: RepairBlocker) => void,
): Inspection | undefined {
  const result: Inspection = {
    components: new Set(), preserved: new Map(), text: new Set(), reads: new Set(), available: new Set(),
    hostActions: [], controls: [], keys: [], reserved: { nodes: 0, events: 0 },
    unnamedRoot: t.isJSXElement(node) && !component(node), meaningful: false,
  };
  const hosts = new Map<t.JSXElement, UnitControl>();
  const setters = new Map([...env.states.values()].map(state => [state.setter, state.name]));
  const missing = new Set<t.Identifier>();
  const permitsEffects = effectBoundary(env, setters);
  const fixedReads = new Set<t.Expression>();
  const fixedEvents = new Set<UnitControl>();
  function retainedHelper(path: NodePath<t.Identifier>) {
    if (path.scope.getBinding(path.node.name)) return;
    const effect = env.effects?.get(path.node.name);
    const control = effect && enabledEvent(path, hosts);
    return control && fixedEvents.has(control) ? effect : undefined;
  }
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
        // 锁定的读值只可原样保留。已有集合调用的业务语义交给 QuickJS。
        // 仍逐节点检查自由引用、写入、权限和预算，新增或改写调用必须通过独立的副作用检查。
        const lockedCall = invocation(path) && (fixedReads.has(path.node) ||
          path.findParent(parent => parent.isExpression() && fixedReads.has(parent.node)));
        const callee = path.isCallExpression() && path.get('callee');
        if (!lockedCall && !(callee && callee.isIdentifier() && retainedHelper(callee)) && !permitsEffects(path)) {
          allowed = false;
          deny?.('effects');
        }
        if (!allowed) path.stop();
      },
      JSXElement(path) {
        const current = path.node;
        const type = component(current);
        const { name, attributes } = current.openingElement;
        if (!t.isJSXIdentifier(name) || (current !== node && !path.parentPath?.isJSXElement())) {
          allowed = false;
          deny?.('boundary');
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
          if (original && hasProtectedChoiceConflict(current, env.states)) {
            allowed = false;
            deny?.('boundary');
            path.stop();
            return;
          }
          const control = inspectControl(path, type, env, original, setters);
          if (control) {
            const previous = env.originalControls?.[result.controls.length];
            if (control.projection && !control.setup && (original ||
                (previous?.projection && !previous.setup && t.isNodesEquivalent(previous.projection, control.projection)))) {
              fixedReads.add(control.projection);
            }
            // 已证明的事件可以原样随控件保留，不允许候选改写内部调用或复用其权限。
            const handler = control.bindings.get(control.event);
            const prior = previous?.bindings.get(control.event);
            if (handler && (original || (prior && t.isNodesEquivalent(prior, handler)))) fixedEvents.add(control);
            hosts.set(current, control);
            result.controls.push(control);
            result.reserved.events++;
          }
        }
        const seen = new Set<string>();
        for (const attr of attributes) {
          const control = hosts.get(current);
          const key = t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name) ? attr.name.name : undefined;
          // 仅影响展示的错误由候选校验处理。身份、事件和外部动作必须能唯一归属。
          if (!key || !t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name) ||
              (seen.has(key) && (!original || key === 'key' || key === control?.event ||
                (type === 'Link' && key === 'href') || (type === 'CopyButton' && key === 'text'))) ||
              (type === 'Link' && key === 'href' && !safeLink(attributeValue(attr)))) {
            allowed = false;
            path.stop();
            return;
          }
          seen.add(attr.name.name);
          const value = attributeValue(attr);
          if (value && attr.name.name === 'key') result.keys.push(value);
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
        if (env.effects?.has(name)) {
          const helper = retainedHelper(path);
          if (!helper || !control || !env.names.has(name)) {
            allowed = false;
            deny?.('effects');
            path.stop();
            return;
          }
          for (const state of helper.writes) control.writes.add(state);
        }
        if (setter !== undefined) {
          const parent = path.parentPath;
          const direct = parent.isJSXExpressionContainer();
          const call = parent.isCallExpression() && path.key === 'callee';
          if (control && (direct || call)) {
            control.writes.add(setter);
            // 事件使用的 setter 属于写集合，不能由此额外开放对底层状态的读取。
            if (control.state === setter || control.missingRead) {
              result.available.add(setter);
            }
            return;
          }
        } else if (!deniedNativeReferences.has(name) && !name.startsWith('$iui')) {
          if (nativeGlobals.has(name)) return;
          if (env.missing?.has(name) || (original && t.isJSXElement(node) && !control &&
              allowedName(name) && !env.names.has(name))) {
            missing.add(path.node);
            return;
          }
          if (allowedName(name) && env.names.has(name)) {
            result.available.add(name);
            if (!(original && control?.setup)) result.reads.add(name);
            return;
          }
        }
        allowed = false;
        if (allowedName(name) && !env.names.has(name) && !setter && !control) deny?.('boundary');
        else deny?.('authority');
        path.stop();
      },
    });
    if (!allowed) return;
    // 声明外的读取必须有可供核对的既有依赖或事件归属，不能猜测整段数据的来源。
    if (original && t.isJSXElement(node) && missing.size && !result.available.size && !result.controls.some(control => control.writes.size)) {
      deny?.('boundary');
      return;
    }
    checked = 0;
    // 此处只核对引用归属与权限。事件形状和读写配对由正常编译器在真实上下文中验证。
    auditNative(body, {
      names: new Set([...env.names, ...setters.keys()]), setters: new Map(), view: () => {}, auditMissing: missing,
      check: (current, depth) => checkExpressionBudget(current, depth, ++checked),
    });
  } catch (error) {
    if (!(error instanceof CompileError || error instanceof RangeError)) throw error;
    if (error instanceof CompileLimitError || error instanceof RangeError) deny?.('limit');
    return;
  }
  if (original) {
    for (const control of result.controls) {
      // 只读引用不能自动授予相应 setter。没有已授权的事件写入时只能引入隔离的局部状态。
      if (control.event === 'onChange' && !control.writes.size) control.setup = true;
      if (control.setup) {
        control.bindings.delete(control.event);
        const field = componentMetadata[control.type].control;
        if (field?.event === 'onChange') control.bindings.delete(field.prop);
      }
    }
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
  if (original.keys.length !== candidate.keys.length ||
      original.keys.some((key, i) => !sameExpression(key, candidate.keys[i]))) return false;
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
    if ([...control.bindings].some(([key, value]) => !sameExpression(value, next.bindings.get(key)))) return false;
    if (control.setup) {
      const [local] = next.writes;
      if (next.writes.size !== 1 || !added.has(local) || used.has(local) ||
          (next.state !== local && !(next.projection && candidate.reads.has(local)))) return false;
      used.add(local);
    } else if ((control.state && control.state !== next.state) ||
        (control.projection && !next.projection) ||
        control.writes.size !== next.writes.size ||
        [...next.writes].some(name => !control.writes.has(name))) return false;
  }
  return used.size === added.size;
}
