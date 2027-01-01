import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { componentMetadata, type UINode, type ViewTemplate } from '@iui/protocol';
import { CompileLimitError } from './diagnostic';
import { checkEventCallback, fail, literalAttribute } from './expression-rules';
import { maxTemplateDepth, maxTemplateNodes } from './identity';
import { acceptsSetter, checkControlWrites, type ControlRead, type ReadControl } from './control-binding';
import { identifyViewFault, type NativeEvent } from './native-policy';

type ViewEvent = NativeEvent & {
  expression: t.Expression;
  change: boolean;
  read?: ControlRead;
};
type ViewSite = {
  site: number;
  path: NodePath<t.JSXElement>;
  template: ViewTemplate;
  key?: t.Expression;
  props: t.ObjectProperty[];
  children: t.Expression[];
  event?: ViewEvent;
};

function readElement(node: t.JSXElement, path: NodePath<t.JSXElement>, site: number, readControl: ReadControl): ViewSite {
  const opening = node.openingElement;
  if (!t.isJSXIdentifier(opening.name)) fail(opening.name, '只能使用注册的组件名');
  const type = opening.name.name as UINode['type'];
  if (!Object.hasOwn(componentMetadata, type)) fail(opening.name, `未知组件 ${type}`);
  const { jsxFields: fields, container, control } = componentMetadata[type];
  const props: Record<string, unknown> = Object.create(null);
  const dynamic = new Map<string, t.Expression>();
  const attributes = new Map<string, t.Expression>();
  const children: t.Expression[] = [];
  const change = control?.event === 'onChange';
  let readAttribute: number | undefined;

  for (const [index, attribute] of opening.attributes.entries()) {
    if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) fail(attribute, '不支持展开或命名空间属性');
    const name = attribute.name.name;
    if (attributes.has(name)) fail(attribute, `重复属性 ${name}`);
    if (name !== 'key' && !Object.hasOwn(fields, name)) fail(attribute, `不支持的属性 ${name}`);
    const value = attribute.value;
    if (value == null && (name === 'key' || fields[name].kind !== 'boolean')) fail(attribute, '该属性需要显式赋值');
    const expression = t.isJSXExpressionContainer(value) ? value.expression : value ?? t.booleanLiteral(true);
    if (t.isJSXEmptyExpression(expression)) fail(attribute, '属性表达式不能为空');
    attributes.set(name, expression);
    if (control?.event === 'onChange' && name === control.prop) readAttribute = index;
    if (name === 'key' || name === control?.event) continue;
    const constant = literalAttribute(expression, fields[name]);
    if (constant !== undefined) props[name] = constant;
    else {
      if (!fields[name].target) fail(attribute, `${name} 不允许动态绑定`);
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
      if (!expression) fail(opening, `缺少 ${control.event}`);
      if (!t.isIdentifier(expression)) checkEventCallback(expression, change);
    } catch (error) {
      identifyViewFault(error, path, control.event);
      throw error;
    }
    event = { expression, writes: new Set(), change };
    if (control.event === 'onChange' && readAttribute !== undefined && dynamic.has(control.prop)) {
      const attr = path.get('openingElement').get('attributes')[readAttribute];
      if (attr.isJSXAttribute()) {
        const value = attr.get('value');
        if (value.isJSXExpressionContainer()) {
          const read = value.get('expression');
          if (read.isExpression()) {
            const binding = readControl(read, control.kind);
            event.read = binding;
            event.acceptsSetter = state => acceptsSetter(binding, state);
          }
        }
      }
    }
  }
  return {
    site, path, template: { type, props, dynamic: [...dynamic.keys()] }, key: attributes.get('key'),
    props: [...dynamic].map(([name, value]) => t.objectProperty(t.stringLiteral(name), value)), children, event,
  };
}

// JSX 工厂返回仅在客体内可识别的节点句柄。回调保存在工厂闭包中。
const guestView = `const [$iuiElement, $iuiResolve, $iuiWrite] = (() => {
  const records = new Map();
  const target = state.$target;
  let allowed;
  let drafts;

  function element(site, key, props, children, event) {
    const reference = Object.freeze(Object.create(null));
    records.set(reference, { site, key, props, children, event });
    return reference;
  }

  function write(name, change) {
    if (!allowed || !allowed.includes(name)) throw new TypeError("事件写入未授权状态");
    drafts[name] = $iuiUpdate(drafts[name], change);
  }

  function resolve(value) {
    let count = 0;
    let selected;
    const ancestors = new Set();
    function children(values, path, depth) {
      const output = [];
      const keys = new Set();
      const sites = new Set();
      function append(value, repeated, arrayDepth) {
        if (value === null || value === undefined || typeof value === "boolean") return;
        if (Array.isArray(value)) {
          if (arrayDepth >= ${maxTemplateDepth} || ancestors.has(value)) throw new TypeError("动态子项数组无效");
          ancestors.add(value);
          for (const child of value) append(child, true, arrayDepth + 1);
          ancestors.delete(value);
          return;
        }
        const record = records.get(value);
        if (!record || ++count > ${maxTemplateNodes} || depth > ${maxTemplateDepth}) throw new TypeError("动态子项无效或超限");
        const { site, props, event } = record;
        let key;
        if (record.key.length) {
          const raw = record.key[0];
          if (typeof raw !== "string" && (typeof raw !== "number" || !Number.isFinite(raw))) {
            throw new TypeError("动态节点 key 必须是字符串或有限数值");
          }
          key = String(raw);
          if (!key.trim() || key.length > 128 || keys.has(key)) throw new TypeError("动态节点 key 无效或重复");
          keys.add(key);
        } else {
          if (repeated || sites.has(site)) throw new TypeError("动态列表项需要唯一 key");
          sites.add(site);
        }
        const next = target === undefined ? path : [...path, [site, key === undefined ? null : key]];
        if (target !== undefined && JSON.stringify(next) === target) selected = { site, event };
        const item = { site, props, children: children(record.children, next, depth + 1) };
        if (key !== undefined) item.key = key;
        output.push(item);
      }
      for (const value of values) append(value, false, 0);
      return output;
    }

    const view = children([value], [], 1);
    if (target === undefined) return { view };
    if (!selected || !selected.event) throw new TypeError("动态事件目标不存在");
    const { site, event } = selected;
    allowed = $iuiEvents[site];
    drafts = Object.create(null);
    for (const name of allowed) drafts[name] = state[name];
    if (event.change) event.callback(state.$event);
    else event.callback();
    return drafts;
  }

  return [element, resolve, write];
})();`;

type AuditView = (
  element: (node: t.JSXElement, path: NodePath<t.JSXElement>) => void,
  events: ReadonlyMap<t.Expression, ViewEvent>,
) => void;

export function viewSetup(templates: readonly ViewTemplate[]) {
  return [`const $iuiEvents = ${JSON.stringify(templates.map(template => template.writes ?? []))};`, guestView];
}

export function compileDynamicView(node: t.Program | t.Expression, audit: AuditView, readControl: ReadControl, scriptOffset?: number) {
  const sites = new Map<t.JSXElement, ViewSite>();
  const events = new Map<t.Expression, ViewEvent>();
  audit((jsx, path) => {
    if (sites.size + (scriptOffset ?? 0) >= maxTemplateNodes) {
      fail(jsx, `动态模板最多 ${maxTemplateNodes} 个节点`, CompileLimitError);
    }
    const site = readElement(jsx, path, sites.size, readControl);
    sites.set(jsx, site);
    if (site.event) events.set(site.event.expression, site.event);
  }, events);

  const writes = new Set<string>();
  const orderedSites = [...sites.values()];
  const templates = orderedSites.map(({ template, event, path }) => {
    if (!event) return template;
    try {
      checkControlWrites(event.expression, event.read, event.writes);
    } catch (error) {
      identifyViewFault(error, path, event.change ? 'onChange' : 'onClick');
      throw error;
    }
    for (const state of event.writes) writes.add(state);
    return { ...template, writes: [...event.writes] };
  });

  function lower(current: t.Node): t.Node {
    if (t.isJSXElement(current)) {
      const { site, key, props, children, event } = sites.get(current)!;
      let handler: t.Expression = t.nullLiteral();
      if (event) {
        let callback = event.expression;
        if (t.isIdentifier(callback)) {
          const value = t.identifier('$iuiValue');
          callback = t.arrowFunctionExpression([value], t.callExpression(callback, [value]));
        }
        handler = t.objectExpression([
          t.objectProperty(t.identifier('change'), t.booleanLiteral(event.change)),
          t.objectProperty(t.identifier('callback'), callback),
        ]);
      }
      const position = t.numericLiteral(site + (scriptOffset ?? 0));
      return t.callExpression(t.identifier('$iuiElement'), [
        // 脚本站点排在内联站点之后，追加脚本时两者的既有索引都保持稳定。
        scriptOffset === undefined ? position : t.binaryExpression('+', t.identifier('$iuiViewOffset'), position),
        t.arrayExpression(key ? [key] : []), t.objectExpression(props),
        t.arrayExpression(children.map(child => lower(child) as t.Expression)), handler,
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

  return { node: sites.size ? lower(node) : node, templates, writes, paths: orderedSites.map(({ path }) => path) };
}
