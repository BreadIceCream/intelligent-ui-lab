import type { NodePath } from '@babel/traverse';
import type { Expression, JSXAttribute, JSXElement, JSXExpressionContainer, Node } from '@babel/types';
import { parseSource, SourceError, type SourceItem } from '@iui/parser';
import {
  componentMetadata, fillCollectionSamples, isCollectionKind, publishProgram, validatePlan, validateProgram,
  type Diagnostic, type ProgramPlan, type ProgramSnapshot, type UINode,
} from '@iui/protocol';
import { CompileError, CompileLimitError, UnresolvedReferenceError, type CompileDiagnosticReason } from './diagnostic';
import { directControlRead } from './control-binding';
import { literalAttribute } from './expression-rules';
import { ScriptScope } from './expression';
import { identifyViewFault, pendingViews } from './native-policy';
import { maxTemplateDepth, maxTemplateNodes, type IdentityPlan } from './identity';

const maxSourceBytes = 64 * 1024;
const encoder = new TextEncoder();

type DraftNode = { id: string; type: string; props: Record<string, unknown>; children?: DraftNode[] };
type DraftProgram = Pick<ProgramPlan, 'targets' | 'bindings'>;
type Position = { line: number; column?: number };
type NodeSite = Position & { element?: JSXElement; attribute?: string; attributes?: ReadonlyMap<string, JSXAttribute> };

const plans = new WeakMap<ProgramSnapshot, ProgramPlan>();

export function inspectPlan(program: ProgramSnapshot): ProgramPlan {
  const plan = plans.get(program);
  if (!plan) throw new TypeError('只可检查当前编译器生成的程序');
  return plan;
}

export function versionProgram(program: ProgramSnapshot, version: number): ProgramSnapshot {
  const versioned = { ...program, version };
  plans.set(versioned, { ...inspectPlan(program), version });
  return versioned;
}

export function checkSourceSize(source: string): void {
  if (source.length <= maxSourceBytes && encoder.encode(source).byteLength <= maxSourceBytes) return;

  let bytes = 0;
  let line = 1;
  for (const character of source) {
    const codePoint = character.codePointAt(0)!;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (bytes > maxSourceBytes) {
      throw new CompileError('input', line, '原文超过 64 KiB 的 UTF-8 大小上限');
    }
    if (character === '\n') line++;
  }
}

export function parse(source: string, final: boolean, recover = false): SourceItem[] {
  try {
    return parseSource(source, final, recover);
  } catch (error) {
    if (error instanceof SourceError) {
      throw new CompileError('parse', error.line, error.message, error.column, error.code && { code: error.code });
    }
    throw error;
  }
}

function at(node: Node): Position {
  const start = node.loc?.start;
  return { line: start?.line ?? 1, column: start && start.column + 1 };
}

function fail({ line, column }: Position, message: string, attribute?: string, reason?: CompileDiagnosticReason): never {
  const error = new CompileError('compile', line, message, column, reason);
  error.attribute = attribute;
  throw error;
}

function limit({ line, column }: Position, message: string): never {
  throw new CompileLimitError('compile', line, message, column, { code: 'compile.complexity-limit' });
}

function compileAttribute<T>(attribute: JSXAttribute, compile: () => T): T {
  try {
    return compile();
  } catch (error) {
    // 属性诊断仍指向属性起点。内部保留未解析名称，用于关联被隔离的上游声明。
    const name = attribute.name.type === 'JSXIdentifier' ? attribute.name.name : undefined;
    if (error instanceof UnresolvedReferenceError) {
      const { line, column } = at(attribute);
      const unresolved = new UnresolvedReferenceError(error.reference, line, column);
      unresolved.attribute = name;
      throw unresolved;
    }
    if (error instanceof CompileError && !(error instanceof CompileLimitError)) fail(at(attribute), error.message, name, error.reason);
    throw error;
  }
}

function validationSite(
  error: Diagnostic,
  sites: ReadonlyMap<string, NodeSite>,
  tree: DraftNode,
  draft: DraftProgram,
  lastLine: number,
): NodeSite {
  let site = error.nodeId === undefined ? undefined : sites.get(error.nodeId);
  let attribute: JSXAttribute | undefined;
  const target = /^\$\.(targets|bindings)\[(\d+)\]/u.exec(error.path);
  if (target) {
    const index = Number(target[2]);
    if (target[1] === 'targets') {
      const entry = draft.targets[index];
      if (entry) {
        site = sites.get(entry.nodeId) ?? site;
        attribute = site?.attributes?.get(entry.prop);
      }
    } else {
      const entry = draft.bindings[index];
      if (entry) {
        site = sites.get(entry.nodeId) ?? site;
        attribute = site?.attributes?.get('onChange') ?? site?.attributes?.get('onClick');
      }
    }
  } else {
    const path = /^\$\.root((?:\.children\[\d+\])*)(?:\.props\.([\w$]+))?/u.exec(error.path);
    if (path) {
      let node: DraftNode | undefined = tree;
      for (const child of path[1].matchAll(/\.children\[(\d+)\]/gu)) node = node?.children?.[Number(child[1])];
      if (node) site = sites.get(node.id) ?? site;
      if (path[2]) attribute = site?.attributes?.get(path[2]);
    }
  }
  if (attribute) return {
    ...at(attribute), element: site?.element,
    attribute: attribute.name.type === 'JSXIdentifier' ? attribute.name.name : undefined,
  };
  return site ?? { line: error.path === '$.answerId' ? 1 : lastLine };
}

export function compileItems(
  items: SourceItem[], answerId: string, identities?: IdentityPlan,
  reservedChecks = 0, waiting?: Set<JSXElement | JSXExpressionContainer>, skipped?: ReadonlySet<number>,
  waitingRoots?: ReadonlySet<number>,
) {
  const root = { id: 'root', type: 'Box', props: {}, children: [] as DraftNode[] };
  const sites = new Map<string, NodeSite>([[root.id, { line: 1 }]]);
  const scope = new ScriptScope({ reservedChecks });
  const draft: DraftProgram = { targets: [], bindings: [] };
  const outputs = new Map<string, string>();
  const views: NonNullable<ProgramPlan['views']> = [];
  const viewNodes: { outer: JSXExpressionContainer; paths: NodePath<JSXElement>[] }[] = [];

  // 权限来自服务端已审核的原文区间。按站点原始顺序关联，不能由客体返回值指定。
  const localStates = new Set(identities?.repairs.flatMap(range => range.reserved.localStates ?? []));
  const nextGrant = new Map<number, number>();
  function restrictEvent(jsx: JSXElement, action?: { writes: string[] }, direct?: string) {
    const offset = jsx.start;
    if (offset == null) return;
    const range = identities?.repairs.find(entry => offset >= entry.start && offset < entry.end);
    const grants = range?.reserved.eventGrants;
    let grant: string[] | null | undefined = null;
    if (range && grants) {
      const index = nextGrant.get(range.start) ?? 0;
      nextGrant.set(range.start, index + 1);
      grant = grants[index];
    }
    if (grant === null) {
      if (localStates.size) {
        if (action) action.writes = action.writes.filter(name => !localStates.has(name));
        if (direct && localStates.has(direct)) fail(at(jsx), '不能跨单元使用修复新增的状态');
      }
      return;
    }
    if (!grant?.length || (direct && !grant.includes(direct))) fail(at(jsx), '修复事件超出已授权范围');
    if (action) action.writes = [...grant];
  }

  function makeNode(type: string, site: NodeSite, id = `n${sites.size}`): DraftNode {
    if (sites.size >= maxTemplateNodes) limit(site, `模板最多 ${maxTemplateNodes} 个节点`);
    sites.set(id, site);
    return { id, type, props: Object.create(null) };
  }

  function bind(node: DraftNode, prop: string, code: string, name?: string) {
    let key = name && name !== '$ui' ? name : `$out${outputs.size}`;
    if (outputs.has(key) && outputs.get(key) !== code) key = `$out${outputs.size}`;
    while (outputs.has(key) && outputs.get(key) !== code) key += '_';
    outputs.set(key, code);
    draft.targets.push({ nodeId: node.id, prop, output: key });
  }

  function element(jsx: JSXElement, depth: number): DraftNode | undefined {
    if (waiting?.has(jsx)) return;
    try {
      return compileElement(jsx, depth);
    } catch (error) {
      if (error instanceof CompileError && !(error instanceof CompileLimitError)) error.element ??= jsx;
      throw error;
    }
  }

  function compileElement(jsx: JSXElement, depth: number): DraftNode {
    const start = jsx.openingElement;
    if (depth > maxTemplateDepth) limit(at(start), `模板最多 ${maxTemplateDepth} 层`);
    if (start.name.type !== 'JSXIdentifier') fail(at(start), '只能使用注册的组件名', undefined, { code: 'compile.unknown-component' });
    const type = start.name.name;
    if (!Object.hasOwn(componentMetadata, type)) fail(at(start), `未知组件 ${type}`, undefined, { code: 'compile.unknown-component' });
    const component = type as UINode['type'];
    const { jsxFields: fields, container, control } = componentMetadata[component];
    const attributes = new Map<string, JSXAttribute>();
    const identity = jsx.start == null ? undefined : identities?.elements.get(jsx.start);
    const node = makeNode(type, { ...at(start), element: jsx, attributes }, identity?.nodeId);
    const { props, id: nodeId } = node;
    let handler: { expression: Expression; attribute: JSXAttribute } | undefined;
    let controlState: string | undefined;
    let controlProjection: Expression | undefined;
    const dynamic = new Set<string>();
    for (const attribute of start.attributes) {
      if (attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier') {
        fail(at(attribute), '不支持展开或命名空间属性', undefined, { code: 'compile.unsupported-property' });
      }
      const key = attribute.name.name;
      if (attributes.has(key)) fail(at(attribute), `重复属性 ${key}`, key, { code: 'compile.duplicate-property' });
      attributes.set(key, attribute);
      if (!Object.hasOwn(fields, key)) fail(at(attribute), `不支持的属性 ${key}`, key, { code: 'compile.unsupported-property', property: key });
      const field = fields[key];
      if (attribute.value == null) {
        if (field.kind !== 'boolean') fail(at(attribute), '该属性需要显式赋值', key, { code: 'compile.missing-property-value' });
        props[key] = true;
        continue;
      }
      const expr = attribute.value.type === 'JSXExpressionContainer' ? attribute.value.expression : attribute.value;
      if (expr.type === 'JSXEmptyExpression') fail(at(attribute), '属性表达式不能为空', key, { code: 'compile.empty-property' });
      if (key === control?.event) {
        handler = { expression: expr, attribute };
        continue;
      }
      // 动态视图已统一审计整棵表达式。顶层属性在折叠前把算式计入同一程序预算。
      const value = compileAttribute(attribute, () => literalAttribute(expr, field, constant => scope.auditExpression(constant)));
      if (value !== undefined) {
        props[key] = value;
        continue;
      }
      if (!field.target) fail(at(attribute), `${key} 不允许动态绑定`, key, { code: 'compile.dynamic-property', property: key });
      dynamic.add(key);
      const controlled = control?.event === 'onChange' && key === control.prop;
      // 只有受控集合输入能直接读取并写回集合状态，其他集合目标仍走派生通道。
      if (expr.type === 'Identifier' && scope.states.has(expr.name)
        && (controlled || !isCollectionKind(field.target) || !Array.isArray(scope.states.get(expr.name)))) {
        if (!controlled && isCollectionKind(field.target)) fail(at(attribute), `${key} 的集合属性需要派生值`, key);
        props[key] = scope.states.get(expr.name);
        draft.targets.push({ nodeId, prop: key, state: expr.name });
        if (controlled) {
          controlState = compileAttribute(attribute, () => directControlRead(expr, scope.states.get(expr.name)!, control.kind)).directState;
        }
      } else {
        const code = compileAttribute(attribute, () => scope.expression(expr));
        props[key] = field.sample;
        bind(node, key, code, expr.type === 'Identifier' ? expr.name : undefined);
        if (controlled) controlProjection = expr;
      }
    }

    if (control) {
      if (!handler) fail(at(start), `缺少 ${control.event}`, control.event, { code: 'compile.event-binding' });
      if (control.event === 'onChange' && !controlState && !controlProjection) {
        fail(at(attributes.get(control.prop) ?? start), `${control.prop} 必须绑定已声明状态或派生输出`, control.prop,
          { code: 'compile.missing-state-binding' });
      }
      const eventId = identity?.eventId ?? `e${draft.bindings.length + 1}`;
      props[control.event] = eventId;
      const { expression, attribute } = handler;
      const action = compileAttribute(attribute, () => scope.action(expression, controlState, control.event === 'onChange' ? control.kind : undefined));
      restrictEvent(jsx, action.action, action.action ? undefined : action.state);
      draft.bindings.push({ nodeId, eventId, ...action });
    }
    if (container) {
      node.children = [];
      let slot = 0;
      for (const child of jsx.children) {
        if (child.type === 'JSXElement') {
          const item = element(child, depth + 1);
          if (item) node.children.push(item);
        } else if (child.type === 'JSXExpressionContainer') {
          if (child.expression.type === 'JSXEmptyExpression') continue;
          // 动态位置不随前面等待声明的兄弟节点数改变。index 仅决定当次插入顺序。
          const id = nodeId + '_v' + slot++;
          if (waiting?.has(child) || (child.start != null && skipped?.has(child.start))) continue;
          try {
            const paths: NodePath<JSXElement>[] = [];
            const view = scope.view(child.expression, id, nodeId, node.children.length, paths);
            for (const [index, template] of view.templates.entries()) {
              if (template.writes) {
                const grant = { writes: template.writes };
                restrictEvent(paths[index].node, grant);
                view.templates[index] = { ...template, writes: grant.writes };
              }
            }
            views.push(view);
            viewNodes.push({ outer: child, paths });
          } catch (error) {
            if (error instanceof CompileError) error.viewOffset = child.start ?? undefined;
            throw error;
          }
        } else if (child.type !== 'JSXText' || child.value.trim()) fail(at(child), '容器中的文本请使用 Text 组件');
      }
    } else if (!start.selfClosing) {
      const key = type === 'Button' ? 'label' : 'content';
      if (!Object.hasOwn(fields, key) || attributes.has(key)) fail(at(start), '此组件不能再添加子内容');
      const parts: string[] = [];
      let hasExpression = false;
      for (const child of jsx.children) {
        if (child.type === 'JSXText') parts.push(JSON.stringify(child.value));
        else if (child.type === 'JSXExpressionContainer' && child.expression.type !== 'JSXEmptyExpression') {
          hasExpression = true;
          parts.push(`(${scope.expression(child.expression)})`);
        } else fail(at(child), '文本子内容只允许文字和表达式');
      }
      if (hasExpression) {
        if (!fields[key].target) fail(at(start), '此组件只支持静态子内容');
        props[key] = fields[key].sample;
        dynamic.add(key);
        bind(node, key, ['""', ...parts].join(' + '));
      } else props[key] = jsx.children.map(child => child.type === 'JSXText' ? child.value : '').join('');
    }
    fillCollectionSamples(component, props, dynamic, node.children?.length);
    return node;
  }

  // 脚本按生成顺序接入。视图使用当前完整声明集，展示顺序仍取原文顺序。
  for (const item of items) if (item.kind === 'script') scope.add(item.body);
  for (const item of items) {
    if (item.kind === 'jsx') {
      if (waiting && (!waitingRoots || item.node.start != null && waitingRoots.has(item.node.start))) {
        pendingViews(item.node, name => scope.declares(name), waiting);
      }
      const view = element(item.node, 2);
      if (view) root.children.push(view);
    } else if (item.kind === 'markdown') {
      const node = makeNode('Markdown', { line: item.line }, identities?.markdown.get(item));
      node.props.content = item.content;
      root.children.push(node);
    }
  }

  const result = validatePlan({
    schemaVersion: 1, answerId, version: 1, root, ...draft,
    ...(views.length ? { views } : {}),
    states: Object.fromEntries(scope.states), source: scope.source(outputs), outputs: [...outputs.keys()],
  });

  function reject(diagnostic: Diagnostic): never {
    const view = /^\$\.views\[(\d+)\](?:\.templates\[(\d+)\](?:\.props\.([\w$]+))?)?/u.exec(diagnostic.path);
    const origin = view ? viewNodes[Number(view[1])] : undefined;
    const path = origin && view?.[2] !== undefined ? origin.paths[Number(view[2])] : undefined;
    const prop = path && view?.[3];
    const viewAttribute = prop && path?.node.openingElement.attributes.find(attr =>
      attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier' && attr.name.name === prop);
    const { line, column, element, attribute }: NodeSite = origin ? at(viewAttribute || path?.node || origin.outer) :
      validationSite(diagnostic, sites, root, draft, items.at(-1)?.line ?? 1);
    const { message, reason } = diagnostic;
    if (reason?.code === 'validate.program-limit') {
      throw new CompileLimitError('validate', line, message, column, reason);
    }
    const error = new CompileError('validate', line, message, column, reason);
    error.element = element;
    error.attribute = attribute;
    error.viewOffset = origin?.outer.start ?? undefined;
    if (path) identifyViewFault(error, path, prop || undefined);
    throw error;
  }
  if (!result.ok) reject(result.error);
  const plan = result.program;
  const published = validateProgram(publishProgram(plan, scope.render(plan, outputs)));
  if (!published.ok) reject(published.error);
  plans.set(published.program, plan);
  return published.program;
}
