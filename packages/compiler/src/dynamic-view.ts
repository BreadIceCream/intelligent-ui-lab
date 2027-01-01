import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { componentMetadata, type UINode, type ViewTemplate, type StateValue } from '@iui/protocol';
import { CompileLimitError } from './diagnostic';
import { fail, literalAttribute } from './expression-rules';
import { checkHandler, checkSetterKind, directControlRead } from './control-binding';
import { maxTemplateNodes } from './identity';
import { identifyViewFault } from './native-policy';

type ViewEvent = {
  expression: t.Expression;
  change: boolean;
};
type ViewSite = {
  site: number;
  path: NodePath<t.JSXElement>;
  template: ViewTemplate;
  key?: t.Expression;
  props: t.ObjectProperty[];
  children?: t.Expression[];
  event?: ViewEvent;
};

function readElement(node: t.JSXElement, path: NodePath<t.JSXElement>, site: number): ViewSite {
  const opening = node.openingElement;
  if (!t.isJSXIdentifier(opening.name)) fail(opening.name, '只能使用注册的组件名', undefined, { code: 'compile.unknown-component' });
  const type = opening.name.name as UINode['type'];
  if (!Object.hasOwn(componentMetadata, type)) fail(opening.name, `未知组件 ${type}`, undefined, { code: 'compile.unknown-component' });
  const { jsxFields: fields, container, control } = componentMetadata[type];
  const props: Record<string, unknown> = Object.create(null);
  const dynamic = new Map<string, t.Expression>();
  const attributes = new Map<string, t.Expression>();
  const children: t.Expression[] = [];
  const change = control?.event === 'onChange';

  for (const attribute of opening.attributes) {
    if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) {
      fail(attribute, '不支持展开或命名空间属性', undefined, { code: 'compile.unsupported-property' });
    }
    const name = attribute.name.name;
    if (attributes.has(name)) fail(attribute, `重复属性 ${name}`, undefined, { code: 'compile.duplicate-property' });
    if (name !== 'key' && !Object.hasOwn(fields, name)) {
      fail(attribute, `不支持的属性 ${name}`, undefined, { code: 'compile.unsupported-property', property: name });
    }
    const value = attribute.value;
    if (value == null && (name === 'key' || fields[name].kind !== 'boolean')) {
      fail(attribute, '该属性需要显式赋值', undefined, { code: 'compile.missing-property-value' });
    }
    const expression = t.isJSXExpressionContainer(value) ? value.expression : value ?? t.booleanLiteral(true);
    if (t.isJSXEmptyExpression(expression)) fail(attribute, '属性表达式不能为空', undefined, { code: 'compile.empty-property' });
    attributes.set(name, expression);
    if (name === 'key' || name === control?.event) continue;
    const constant = literalAttribute(expression, fields[name]);
    if (constant !== undefined) props[name] = constant;
    else {
      if (!fields[name].target) fail(attribute, `${name} 不允许动态绑定`, undefined, { code: 'compile.dynamic-property', property: name });
      dynamic.set(name, expression);
    }
  }

  if (container) {
    for (const child of node.children) {
      if (t.isJSXElement(child)) children.push(child);
      else if (t.isJSXExpressionContainer(child)) {
        if (!t.isJSXEmptyExpression(child.expression)) children.push(child.expression);
      } else if (!t.isJSXText(child) || child.value.trim()) fail(child, '容器中的文本请使用 Text 组件');
    }
  } else if (!opening.selfClosing) {
    const name = type === 'Button' ? 'label' : 'content';
    if (!Object.hasOwn(fields, name) || attributes.has(name)) fail(opening, '此组件不能再添加子内容');
    let combined: t.Expression = t.stringLiteral('');
    let text = '';
    let hasExpression = false;
    for (const child of node.children) {
      if (t.isJSXText(child)) {
        text += child.value;
        combined = t.binaryExpression('+', combined, t.stringLiteral(child.value));
      } else if (t.isJSXExpressionContainer(child)) {
        if (t.isJSXEmptyExpression(child.expression)) continue;
        hasExpression = true;
        combined = t.binaryExpression('+', combined, child.expression);
      } else fail(child, '文本子内容只允许文字和表达式');
    }
    if (hasExpression) dynamic.set(name, combined);
    else props[name] = text;
  }

  let event: ViewEvent | undefined;
  if (control) {
    const expression = attributes.get(control.event);
    try {
      if (!expression) fail(opening, `缺少 ${control.event}`, undefined, { code: 'compile.event-binding' });
    } catch (error) {
      identifyViewFault(error, path, control.event);
      throw error;
    }
    event = { expression, change };
  }
  return {
    site, path, template: { type, props, dynamic: [...dynamic.keys()] }, key: attributes.get('key'),
    props: [...Object.entries(props).map(([name, value]) => t.objectProperty(t.stringLiteral(name), t.valueToNode(value))),
      ...[...dynamic].map(([name, value]) => t.objectProperty(t.stringLiteral(name), value))],
    children: container ? children : undefined, event,
  };
}

type AuditView = (element: (node: t.JSXElement, path: NodePath<t.JSXElement>) => void) => void;

export function compileDynamicView(node: t.Program | t.Expression, audit: AuditView, states: ReadonlyMap<string, StateValue>, setters: ReadonlyMap<string, string>, scriptOffset?: number) {
  const sites = new Map<t.JSXElement, ViewSite>();
  audit((jsx, path) => {
    if (sites.size + (scriptOffset ?? 0) >= maxTemplateNodes) {
      fail(jsx, `动态模板最多 ${maxTemplateNodes} 个节点`, CompileLimitError);
    }
    const site = readElement(jsx, path, sites.size);
    sites.set(jsx, site);
  });

  const orderedSites = [...sites.values()];
  const templates = orderedSites.map(({ template, event, path }) => {
    if (!event) return template;
    const control = componentMetadata[template.type].control!;
    const change = control.event === 'onChange';
    const isGlobal = (name: string) => {
      const binding = path.scope.getBinding(name);
      return !binding || binding.scope.path.isProgram();
    };
    const handler = event.expression;
    const setter = t.isIdentifier(handler) && isGlobal(handler.name) ? setters.get(handler.name) : undefined;
    try {
      if (change) {
        const prop = path.node.openingElement.attributes.find(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: control.prop }));
        const read = t.isJSXAttribute(prop) && t.isJSXExpressionContainer(prop.value) && prop.value.expression;
        if (read && t.isIdentifier(read) && isGlobal(read.name) && states.has(read.name)) {
          directControlRead(read, states.get(read.name)!, control.kind);
        }
      }
      if (t.isCallExpression(handler) && t.isIdentifier(handler.callee) && isGlobal(handler.callee.name)) checkHandler(handler, setters);
      if (setter) checkSetterKind(handler, states.get(setter)!, change ? control.kind : undefined);
    } catch (error) {
      identifyViewFault(error, path);
      throw error;
    }
    return { ...template, transaction: true as const, writes: setter ? [setter] : [...states.keys()] };
  });

  function lower(current: t.Node): t.Node {
    if (t.isJSXElement(current)) {
      const { site, template, key, props, children, event } = sites.get(current)!;
      let handler: t.Expression | undefined;
      if (event) {
        handler = t.arrayExpression([t.booleanLiteral(event.change), event.expression]);
      }
      const position = scriptOffset === undefined ? t.numericLiteral(site) :
        t.unaryExpression('-', t.numericLiteral(site + scriptOffset + 1));
      // 负数区分脚本站点，直到进入动态区域才加上该区域的内联站点数量。
      const childFactory = children && t.arrowFunctionExpression([], t.arrayExpression(
        children.map(child => lower(child) as t.Expression),
      ));
      return t.callExpression(t.identifier('$iuiCreateElement'), [
        position, t.stringLiteral(template.type),
        key ? t.arrayExpression([key]) : t.nullLiteral(), t.objectExpression(props),
        ...(childFactory || handler ? [childFactory ?? t.nullLiteral()] : []),
        ...(handler ? [handler] : []),
      ]);
    }
    const copy = { ...current };
    const fields: Record<string, unknown> = copy;
    for (const field of t.VISITOR_KEYS[current.type]) {
      const value = fields[field];
      if (Array.isArray(value)) fields[field] = value.map(item => t.isNode(item) ? lower(item) : item);
      else if (t.isNode(value)) fields[field] = lower(value);
    }
    return copy;
  }

  return { node: sites.size ? lower(node) : node, templates, paths: orderedSites.map(({ path }) => path) };
}
