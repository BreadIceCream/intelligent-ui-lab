import { componentMetadata, type ComponentField } from './component-metadata';
import { choiceOptions, readChoiceOptions } from './choice-options';
import { readStateWrites, readTransaction } from './state-data';
import type { ChoiceOptions, DynamicView, StateValue, UINode, ViewTemplate } from './types';
import { checkComponentSource, readHttpsLink, validateTree } from './validate-tree';
import { atField, atIndex, checkFields, fail, readArray, readNonEmptyString, readObject, type Site } from './validation-data';

function matchesKind(value: unknown, kind: ComponentField['kind']): boolean {
  switch (kind) {
    case 'number[]': return Array.isArray(value) && value.every(item => typeof item === 'number');
    case 'string[]': return Array.isArray(value) && value.every(item => typeof item === 'string');
    case 'string[][]': return Array.isArray(value) && value.every(item => matchesKind(item, 'string[]'));
    default: return typeof value === kind;
  }
}

function readTemplate(input: unknown, site: Site, states: Record<string, StateValue>): ViewTemplate {
  const data = readObject(input, site);
  checkFields(data, ['type', 'props', 'dynamic', 'writes', 'transaction'], site);
  const typeSite = atField(site, 'type');
  const name = readNonEmptyString(data.type, typeSite);
  if (name === 'Markdown' || !Object.hasOwn(componentMetadata, name)) fail(typeSite, '此组件不能用于动态视图');
  const type = name as UINode['type'];
  const { jsxFields: fields, control, container } = componentMetadata[type];

  const dynamic = new Set<string>();
  const dynamicSite = atField(site, 'dynamic');
  for (const [index, value] of readArray(data.dynamic, dynamicSite).entries()) {
    const itemSite = atIndex(dynamicSite, index);
    const field = readNonEmptyString(value, itemSite);
    if (!Object.hasOwn(fields, field) || !fields[field].target) fail(itemSite, '此属性不支持动态绑定');
    if (dynamic.has(field)) fail(itemSite, '动态属性不能重复');
    dynamic.add(field);
  }

  const propsSite = atField(site, 'props');
  const props = readObject(data.props, propsSite);
  for (const [key, value] of Object.entries(props)) {
    const propSite = atField(propsSite, key);
    if (key === control?.event || !Object.hasOwn(fields, key)) fail(propSite, '此属性不能用于模板静态属性');
    if (dynamic.has(key)) fail(propSite, '静态属性不能同时声明为动态属性');
    const field = fields[key];
    if (field.kind === 'option[]') readChoiceOptions(value, propSite);
    else if (!matchesKind(value, field.kind)) fail(propSite, `必须是${field.description}`);
    if (field.values && !field.values.some(option => value === option)) fail(propSite, `必须是 ${field.values.join(' 或 ')}`);
  }
  for (const [key, field] of Object.entries(fields)) {
    if (field.required &&
        field.defaultValue === undefined && key !== control?.event && !dynamic.has(key) && !Object.hasOwn(props, key)) {
      fail(atField(propsSite, key), '缺少必需的模板属性');
    }
  }
  if (type === 'Link') readHttpsLink(props.href, atField(propsSite, 'href'));
  if (dynamic.size) checkComponentSource(type, props, propsSite, dynamic);

  // 含动态字段时，属性之间的约束由实际实例通过整树校验。
  if (dynamic.size === 0) {
    const children = type === 'Tabs' ? choiceOptions(props.options as ChoiceOptions).map((_, index) => ({
      id: `panel_${index}`, type: 'Box', props: {}, children: [],
    })) : [];
    const node = {
      id: 'template', type, props: { ...props, ...(control && { [control.event]: 'template' }) },
      ...(container && { children }),
    };
    const result = validateTree(node);
    if (!result.ok) fail({ ...site, path: site.path + result.error.path.slice(1) }, result.error.message, result.error.reason);
  }

  const writesSite = atField(site, 'writes');
  const template = { type, props: { ...props }, dynamic: [...dynamic] };
  if (control) {
    if (!Object.hasOwn(data, 'writes')) fail(writesSite, '控件模板必须声明写入状态');
    return { ...template, ...readTransaction(data, site), writes: readStateWrites(data.writes, states, writesSite) };
  }
  if (Object.hasOwn(data, 'transaction') || Object.hasOwn(data, 'writes')) fail(writesSite, '只有可绑定事件的控件模板可以声明写入状态');
  return template;
}

export function readViews(
  input: unknown, site: Site, nodes: ReadonlyMap<string, { node: UINode }>, states: Record<string, StateValue>,
): DynamicView[] {
  const ids = new Set<string>();
  return readArray(input, site).map((item, viewIndex): DynamicView => {
    const viewSite = atIndex(site, viewIndex);
    const data = readObject(item, viewSite);
    checkFields(data, ['id', 'parentId', 'index', 'source', 'templates'], viewSite);
    const idSite = atField(viewSite, 'id');
    const id = readNonEmptyString(data.id, idSite);
    if (ids.has(id)) fail(idSite, '动态视图 ID 不能重复');
    ids.add(id);

    const parentSite = atField(viewSite, 'parentId');
    const parentId = readNonEmptyString(data.parentId, parentSite);
    const parent = nodes.get(parentId)?.node;
    if (parent?.children === undefined) fail(parentSite, '动态视图的父节点必须是静态容器');

    const index = data.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > parent.children.length) {
      fail(atField(viewSite, 'index'), '插入位置必须是静态子节点范围内的整数索引');
    }
    const source = readNonEmptyString(data.source, atField(viewSite, 'source'));
    const templatesSite = atField(viewSite, 'templates');
    const templates = readArray(data.templates, templatesSite).map((template, templateIndex) =>
      readTemplate(template, atIndex(templatesSite, templateIndex), states));
    return { id, parentId, index, source, templates };
  });
}
