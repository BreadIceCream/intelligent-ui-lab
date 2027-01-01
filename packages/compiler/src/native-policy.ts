import traverse, { type Binding, type NodePath, type Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { componentMetadata, nativeGlobalNames, type UINode } from '@iui/protocol';
import { CompileError, CompileLimitError, UnresolvedReferenceError } from './diagnostic';
import { eventEffects, type EventEffects } from './event-effects';
import { fail } from './expression-rules';

// Babel 7 的 CommonJS 入口在原生 ESM 与 Vite 中展开方式不同。
const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

export const nativeGlobals: ReadonlySet<string> = new Set(nativeGlobalNames);

export const deniedNativeReferences: ReadonlySet<string> = new Set([
  'useState', 'arguments', '$event', 'Function', 'eval', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction',
  'Date', 'Promise', 'Proxy', 'Reflect', 'Symbol', 'Intl', 'Atomics', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry',
  'ArrayBuffer', 'SharedArrayBuffer', 'WebAssembly', 'globalThis', 'global', 'window', 'document', 'self', 'navigator', 'location',
  'history', 'screen', 'frames', 'opener', 'crypto', 'performance', 'localStorage', 'sessionStorage', 'indexedDB', 'caches',
  'console', 'process', 'require', 'module', 'exports', '__dirname', '__filename', 'Buffer', 'Deno', 'Bun', 'fetch',
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'Request', 'Response', 'Headers',
  'postMessage', 'importScripts', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask',
]);

const dangerousFields = new Set([
  '__proto__', 'prototype', 'constructor', 'caller', 'callee', 'arguments', 'setPrototypeOf', 'defineProperty',
  'defineProperties', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
]);

type NativeContext = {
  names: ReadonlySet<string>;
  setters: ReadonlyMap<string, string>;
  declared?: Set<string>;
  hooks?: ReadonlySet<t.CallExpression>;
  writes?: Set<string>;
  view?: (node: t.JSXElement, path: NodePath<t.JSXElement>) => void;
  events?: ReadonlyMap<t.Expression, NativeEvent>;
  effects?: EventEffects;
  publishEffects?: (effects: EventEffects) => void;
  reference?: (path: NodePath<t.Identifier>) => void;
  auditMissing?: ReadonlySet<t.Identifier>;
  check: (node: t.Node, depth: number) => void;
};

export type NativeEvent = {
  change?: boolean;
  writes: Set<string>;
  acceptsSetter?: (state: string) => boolean;
};

type ReadSite = { name: string; binding: Binding | undefined };

/** 只跟踪词法读取和声明的引用边。调用结果仍由客体按原生 JS 求值。 */
export function nativeStateReader(definitions: ReadonlyMap<string, Binding>, states: ReadonlyMap<string, unknown>) {
  const edges = new WeakMap<Binding, ReadSite[]>();
  function references(path: NodePath) {
    const sites: ReadSite[] = [];
    function add(reference: NodePath) {
      if (!reference.isIdentifier()) return;
      const { name } = reference.node;
      sites.push({ name, binding: reference.scope.getBinding(name) });
    }
    if (path.isReferencedIdentifier()) add(path);
    path.traverse({ ReferencedIdentifier: add });
    return sites;
  }

  return (path: NodePath) => {
    const pending = references(path);
    const reads = new Set<string>();
    const visited = new Set<Binding>();
    const containingScopes = new Set(path.getAncestry().map(site => site.scope));
    let localInput = false;
    for (let index = 0; index < pending.length; index++) {
      const { name, binding } = pending[index];
      const global = definitions.get(name);
      if (states.has(name) && (!binding || binding === global)) {
        reads.add(name);
        continue;
      }
      const owner = binding ?? global;
      if (!owner || visited.has(owner)) continue;
      visited.add(owner);
      if (owner.kind === 'param') {
        if (containingScopes.has(owner.scope)) localInput = true;
        continue;
      }
      let next = edges.get(owner);
      if (!next) {
        next = references(owner.path);
        edges.set(owner, next);
      }
      pending.push(...next);
    }
    return { reads, localInput };
  };
}

export function inspectExpressionPath<T>(node: t.Expression, inspect: (path: NodePath<t.Expression>) => T): T {
  let result!: T;
  visit(t.file(t.program([t.expressionStatement(node)])), {
    ExpressionStatement(path) {
      result = inspect(path.get('expression'));
      path.stop();
    },
  });
  return result;
}

export function isViewData(path: NodePath): boolean {
  return !!path.findParent(parent => {
    if (parent.isJSXAttribute()) return true;
    if (!parent.isJSXExpressionContainer() || !parent.parentPath?.isJSXElement()) return false;
    const tag = parent.parentPath.node.openingElement.name;
    return t.isJSXIdentifier(tag) && Object.hasOwn(componentMetadata, tag.name) &&
      !componentMetadata[tag.name as UINode['type']].container;
  });
}

export function identifyViewFault(error: unknown, path: NodePath, attribute?: string) {
  if (!(error instanceof CompileError) || error instanceof CompileLimitError || error.viewSite) return;
  const host = path.isJSXElement() ? path : path.findParent(parent => parent.isJSXElement());
  if (!host?.isJSXElement()) return;
  const { node } = host;
  if (node.start == null || node.end == null || (!node.openingElement.selfClosing && !node.closingElement)) return;
  const locals = new Set<string>();
  for (let scope: Scope | undefined = host.scope; scope && !scope.path.isProgram(); scope = scope.parent ?? undefined) {
    for (const name of Object.keys(scope.bindings)) locals.add(name);
  }
  error.viewSite = { node, locals };
  if (attribute !== undefined) {
    error.attribute = attribute;
  } else {
    const ancestor = path.isJSXAttribute() ? path : path.findParent(parent => parent.isJSXAttribute());
    const direct = ancestor?.isJSXAttribute() && ancestor.parentPath?.parentPath?.node === node ? ancestor.node : undefined;
    const atPosition = direct ?? node.openingElement.attributes.find(attr =>
      attr.loc?.start.line === error.line && attr.loc.start.column + 1 === error.column);
    if (t.isJSXAttribute(atPosition) && t.isJSXIdentifier(atPosition.name)) error.attribute ??= atPosition.name.name;
  }
}

function internalName(name: string): boolean {
  return name === '$event' || name === '$target' || name.startsWith('$iui');
}

function checkBudget(body: t.Statement[], check: NativeContext['check']): void {
  // 先限深，再允许 Babel 递归建立作用域。遍历的是会用于缺名审计的同一批 AST。
  const pending = body.map(node => ({ node: node as t.Node, depth: 0 })).reverse();
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    check(node, depth);
    const keys = t.VISITOR_KEYS[node.type];
    for (let i = keys.length - 1; i >= 0; i--) {
      const value: unknown = node[keys[i] as keyof typeof node];
      if (Array.isArray(value)) {
        for (let index = value.length - 1; index >= 0; index--) {
          if (t.isNode(value[index])) pending.push({ node: value[index], depth: depth + 1 });
        }
      } else if (t.isNode(value)) {
        pending.push({ node: value, depth: depth + 1 });
      }
    }
  }
}

function staticField(node: t.Node, computed: boolean): string | undefined {
  if (!computed && t.isIdentifier(node)) return node.name;
  if (t.isStringLiteral(node)) return node.value;
  if (t.isTemplateLiteral(node) && !node.expressions.length) return node.quasis[0].value.cooked ?? undefined;
}

function isNativeMath(node: t.Node | null | undefined, scope: Scope, context: NativeContext): boolean {
  return t.isIdentifier(node, { name: 'Math' }) && !scope.getBinding('Math') && !context.names.has('Math');
}

function hookBinding(binding: Binding | undefined, context: NativeContext): boolean {
  const declaration = binding?.path.node;
  return t.isVariableDeclarator(declaration) && t.isCallExpression(declaration.init) && context.hooks?.has(declaration.init) === true;
}

function checkWrite(target: t.Node, scope: Scope, context: NativeContext): void {
  if (t.isIdentifier(target)) {
    const binding = scope.getBinding(target.name);
    if (!binding || hookBinding(binding, context)) fail(target, '不能改写外部或只读绑定');
  } else if (t.isMemberExpression(target) || t.isOptionalMemberExpression(target)) {
    checkWrite(target.object, scope, context);
  } else if (t.isArrayPattern(target)) {
    for (const value of target.elements) if (value) checkWrite(value, scope, context);
  } else if (t.isObjectPattern(target)) {
    for (const prop of target.properties) checkWrite(t.isObjectProperty(prop) ? prop.value : prop.argument, scope, context);
  } else if (t.isRestElement(target)) {
    checkWrite(target.argument, scope, context);
  } else if (t.isAssignmentPattern(target)) {
    checkWrite(target.left, scope, context);
  }
}

// 恢复审计只判断缺名是否可能被当作调用目标。静态成员直接作用于容器时，
// 数组项或不同名称的对象属性是数据。动态选择与同名属性仍按潜在调用处理。
function separateMember(child: NodePath, container: NodePath): boolean {
  const access = container.parentPath;
  if (!(access?.isMemberExpression() || access?.isOptionalMemberExpression()) ||
      access.node.object !== container.node || access.node.computed || !t.isIdentifier(access.node.property) ||
      access.key !== 'callee') return false;
  if (container.isArrayExpression()) return true;
  if (!container.isObjectExpression() || !child.isObjectProperty()) return false;
  const key = staticField(child.node.key, child.node.computed);
  return key !== undefined && key !== access.node.property.name;
}

function usesMissingAsCallable(path: NodePath<t.Identifier>): boolean {
  let child: NodePath<t.Node> = path;
  let parent: NodePath<t.Node> | null = path.parentPath;
  while (parent && !parent.isStatement() && !parent.isFunction()) {
    if (parent.isCallExpression() || parent.isOptionalCallExpression() || parent.isNewExpression()) {
      return parent.node.callee === child.node;
    }
    if (parent.isTaggedTemplateExpression()) return parent.node.tag === child.node;
    if (separateMember(child, parent)) return false;
    if ((parent.isMemberExpression() || parent.isOptionalMemberExpression()) && parent.node.object !== child.node) return false;
    child = parent;
    parent = parent.parentPath;
  }
  return false;
}

function checkReference(path: NodePath<t.Identifier>, context: NativeContext, written: Set<string>,
  effects?: ReturnType<typeof eventEffects>): void {
  const { name } = path.node;
  const binding = path.scope.getBinding(name);
  if (internalName(name) || name === 'arguments') fail(path.node, '不能访问保留的内部变量');

  const state = context.setters.get(name);
  const event = context.events?.get(path.node);
  if (event && state !== undefined && (!binding || hookBinding(binding, context))) {
    if (!event.acceptsSetter?.(state)) {
      fail(path.node, '直接 setter 必须对应控件绑定的状态');
    }
    event.writes.add(state);
    return;
  }
  if (state !== undefined && (!binding || hookBinding(binding, context))) {
    const call = path.parentPath;
    if (call?.isCallExpression() && call.node.callee === path.node &&
        call.node.arguments.length === 1 && t.isExpression(call.node.arguments[0])) {
      if (context.writes) {
        written.add(state);
        return;
      }
      if (context.events) {
        const handler = path.findParent(parent => parent.isExpression() && context.events!.has(parent.node));
        if (handler?.isExpression()) {
          context.events.get(handler.node)!.writes.add(state);
          return;
        }
      }
      if (effects) { effects.setter(path, state); return; }
    }
    fail(path.node, 'setter 仅可在事件中直接传入一个参数调用');
  }

  if (name === 'useState') {
    const call = path.parentPath;
    if (call?.isCallExpression() && call.node.callee === path.node && context.hooks?.has(call.node)) return;
    fail(path.node, 'useState 仅可用于顶层状态声明');
  }
  if (binding || context.names.has(name) || nativeGlobals.has(name)) return;
  if (!deniedNativeReferences.has(name) && !path.scope.hasBinding(name) &&
      context.auditMissing?.has(path.node) && !usesMissingAsCallable(path)) return;
  const location = path.node.loc?.start;
  throw new UnresolvedReferenceError(name, location?.line ?? 1, location && location.column + 1);
}

function checkSyntax(path: NodePath<t.Node>, context: NativeContext): void {
  const { node } = path;
  if (t.isImport(node) || t.isImportExpression(node) || t.isImportDeclaration(node) || t.isExportDeclaration(node) ||
      t.isMetaProperty(node) || t.isThisExpression(node) || t.isSuper(node) || t.isWithStatement(node) ||
      t.isDebuggerStatement(node) || (t.isJSXElement(node) && !context.view) || t.isJSXFragment(node)) {
    fail(node, '不允许模块、宿主或动态界面语法');
  }
  if (path.isJSXElement() && context.view) {
    if (isViewData(path)) fail(node, '属性、事件和文本子内容中不能嵌套 JSX');
    context.view(path.node, path);
  }
  if (t.isAwaitExpression(node) || t.isYieldExpression(node) || (t.isFunction(node) && (node.async || node.generator)) ||
      (t.isForOfStatement(node) && node.await) || (t.isVariableDeclaration(node) && node.kind === 'await using')) {
    fail(node, '只允许同步计算');
  }
  if (t.isClassAccessorProperty(node) || ((t.isObjectMethod(node) || t.isClassMethod(node) || t.isClassPrivateMethod(node)) &&
      (node.kind === 'get' || node.kind === 'set'))) {
    fail(node, '禁止声明访问器');
  }

  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
    const key = staticField(node.property, node.computed);
    if (key !== undefined && dangerousFields.has(key)) fail(node.property, '禁止读取或声明保留字段');
    if (key === 'random' && isNativeMath(node.object, path.scope, context)) fail(node.property, '禁止使用 Math.random');
  } else if (t.isObjectProperty(node) || t.isObjectMethod(node) || t.isClassMethod(node) || t.isClassProperty(node)) {
    const key = staticField(node.key, node.computed);
    if (key !== undefined && dangerousFields.has(key)) fail(node.key, '禁止读取或声明保留字段');
    if (key === 'random' && path.parentPath?.isObjectPattern()) {
      const owner = path.parentPath.parent;
      const input = t.isVariableDeclarator(owner) ? owner.init : t.isAssignmentExpression(owner) ? owner.right : undefined;
      if (isNativeMath(input, path.scope, context)) fail(node.key, '禁止使用 Math.random');
    }
  }

  if (t.isAssignmentExpression(node)) checkWrite(node.left, path.scope, context);
  else if (t.isUpdateExpression(node)) checkWrite(node.argument, path.scope, context);
  else if ((t.isForOfStatement(node) || t.isForInStatement(node)) && !t.isVariableDeclaration(node.left)) {
    checkWrite(node.left, path.scope, context);
  } else if (t.isUnaryExpression(node, { operator: 'delete' })) {
    checkWrite(node.argument, path.scope, context);
  }
}

// 普通自由引用可等待后置声明。控件标签、局部回调绑定和对象键不构成待解析的声明。
type PendingView = t.JSXElement | t.JSXExpressionContainer;
export function pendingViews(root: t.JSXElement, declared: (name: string) => boolean, pending: Set<PendingView>) {
  try {
    visit(t.file(t.program([t.expressionStatement(root)])), {
      ReferencedIdentifier(path) {
        if (!path.isIdentifier()) return;
        const { name } = path.node;
        if (declared(name) || nativeGlobals.has(name) || deniedNativeReferences.has(name) ||
            internalName(name) || path.scope.getBinding(name)) return;
        let owner: PendingView | undefined;
        for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
          if (!owner && parent.isJSXElement()) owner = parent.node;
          if (parent.isJSXExpressionContainer() && parent.parentPath?.isJSXElement()) {
            const host = parent.parentPath.node;
            const tag = host.openingElement.name;
            owner = t.isJSXIdentifier(tag) && Object.hasOwn(componentMetadata, tag.name) &&
              componentMetadata[tag.name as UINode['type']].container ? parent.node : host;
          }
        }
        if (owner) pending.add(owner);
      },
      JSXElement: {
        exit({ node }) {
          const { name, selfClosing } = node.openingElement;
          if (!t.isJSXIdentifier(name) || !Object.hasOwn(componentMetadata, name.name) ||
              !componentMetadata[name.name as UINode['type']].requiresCompleteChildren) return;
          // 旧协议的临时闭合没有结束标签。整组校验所需的直接子项也必须先就绪。
          if ((!selfClosing && !node.closingElement) || node.children.some(child =>
            (t.isJSXElement(child) || t.isJSXExpressionContainer(child)) && pending.has(child))) {
            pending.add(node);
          }
        },
      },
    });
  } catch (error) {
    if (error instanceof RangeError) fail(root, '计算语法最多允许 64 层嵌套', CompileLimitError);
    throw error;
  }
}

export function auditNative(body: t.Statement[], context: NativeContext) {
  checkBudget(body, context.check);
  if (!body.length) return;
  const written = new Set<string>();
  const effects = context.effects && eventEffects(context.effects, context.events, context.writes && written);
  let declared: Readonly<Record<string, Binding>> | undefined;
  function rethrow(error: unknown, path: NodePath): never {
    if (context.view) identifyViewFault(error, path);
    throw error;
  }
  try {
    visit(t.file(t.program(body, [], 'module')), {
      enter(path) {
        try {
          checkSyntax(path, context);
        } catch (error) {
          rethrow(error, path);
        }
      },
      Program(path) {
        if (context.declared) declared = path.scope.bindings;
      },
      Identifier(path) {
        if (path.isBindingIdentifier() && (internalName(path.node.name) || path.node.name === 'useState')) {
          try {
            fail(path.node, '不能声明保留的变量名');
          } catch (error) {
            rethrow(error, path);
          }
        }
      },
      ReferencedIdentifier(path) {
        if (!path.isIdentifier()) return;
        try {
          checkReference(path, context, written, effects);
          effects?.reference(path);
          context.reference?.(path);
        } catch (error) {
          rethrow(error, path);
        }
      },
    });
  } catch (error) {
    if (error instanceof RangeError) fail(body[0], '计算语法最多允许 64 层嵌套', CompileLimitError);
    throw error;
  }
  if (effects) {
    const summary = effects.finish(declared);
    context.publishEffects?.(summary);
  }
  if (context.writes) for (const state of written) context.writes.add(state);
  if (context.declared && declared) for (const name of Object.keys(declared)) context.declared.add(name);
  return declared;
}
