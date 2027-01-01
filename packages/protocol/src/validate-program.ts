import { componentMetadata } from './component-metadata';
import { maxTemplateNodes, readProgramInput } from './program-input';
import { readBindings, readName, readOutputs, readStates, type BoundControl } from './program-fields';
import { isCollectionKind, planCollectionKinds } from './program-targets';
import { lookupState, readStateWrites, readTransaction } from './state-data';
import type { Diagnostic, ProgramPlan, ProgramSnapshot, StaticGrant, UINode } from './types';
import {
  ValidationError, atField, atIndex, checkFields, fail, readArray, readNonEmptyString, readObject, type Site,
} from './validation-data';

/** 编译期分析结果只投影为权限与类型，不发布模板、位置、占位值或代码段。 */
export function publishProgram(plan: ProgramPlan, source: string): ProgramSnapshot {
  const { answerId, version, states, outputs, bindings } = plan;
  const grants = new Map<string, StaticGrant>();
  function visit(node: UINode) {
    grants.set(node.id, { id: node.id, type: node.type, fields: [] });
    node.children?.forEach(visit);
  }
  visit(plan.root);
  for (const target of plan.targets) {
    const grant = grants.get(target.nodeId)!;
    grant.fields.push(target.prop);
    const control = componentMetadata[grant.type]?.control;
    if (control?.event === 'onChange' && control.prop === target.prop && target.state !== undefined) {
      grant.read = target.state;
    }
  }
  const regions = (plan.views ?? []).map(({ id, templates }) => ({
    id, sites: templates.map(({ type, dynamic, writes, transaction }) => ({ type, fields: dynamic, ...(transaction && { transaction }), ...(writes && { writes }) })),
  }));
  return { schemaVersion: 2, answerId, version, states, source, outputs, bindings,
    collections: planCollectionKinds(plan), sites: [...grants.values()], regions };
}

function readGrant(data: Record<string, unknown>, site: Site, dynamic: boolean) {
  const typeSite = atField(site, 'type');
  const type = readNonEmptyString(data.type, typeSite) as UINode['type'];
  if (!Object.hasOwn(componentMetadata, type) || (dynamic && type === 'Markdown')) {
    fail(typeSite, '组件未登记或不可用于此处');
  }
  const definition = componentMetadata[type];
  const available = dynamic ? definition.jsxFields : definition.fields;
  const fieldsSite = atField(site, 'fields');
  const fields = new Set<string>();
  for (const [i, value] of readArray(data.fields, fieldsSite).entries()) {
    const fieldSite = atIndex(fieldsSite, i);
    const key = readNonEmptyString(value, fieldSite);
    if (fields.has(key) || !Object.hasOwn(available, key) || !available[key].target) {
      fail(fieldSite, '计算字段未获授权或重复');
    }
    fields.add(key);
  }
  return { type, fields: [...fields] };
}

export function validateProgram(input: unknown): { ok: true; program: ProgramSnapshot } | { ok: false; error: Diagnostic } {
  try {
    const site = { path: '$' };
    const data = readObject(readProgramInput(input, site), site);
    if (data.schemaVersion !== 2) fail(atField(site, 'schemaVersion'), '仅支持第二版程序，请重新生成回答');
    checkFields(data, ['schemaVersion', 'answerId', 'version', 'states', 'source', 'outputs', 'collections', 'bindings', 'sites', 'regions'], site);
    const answerId = readNonEmptyString(data.answerId, atField(site, 'answerId'));
    const version = data.version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
      fail(atField(site, 'version'), '必须是正安全整数');
    }
    const states = readStates(data.states, atField(site, 'states'));
    const source = readNonEmptyString(data.source, atField(site, 'source'));
    const outputs = readOutputs(data.outputs, atField(site, 'outputs'));
    if (outputs.has('$ui')) fail(atField(site, 'outputs'), '不能使用保留输出名 $ui');
    const collections: ProgramSnapshot['collections'] = Object.create(null);
    const kindsSite = atField(site, 'collections');
    for (const [key, value] of Object.entries(readObject(data.collections, kindsSite))) {
      if (!outputs.has(key) || typeof value !== 'string' || (!isCollectionKind(value) && value !== 'stringOption[]')) {
        fail(atField(kindsSite, key), '集合输出未声明或类型不合法');
      }
      collections[key] = value;
    }

    const controls = new Map<string, BoundControl>();
    const ids = new Set<string>();
    const sitesField = atField(site, 'sites');
    const sites = readArray(data.sites, sitesField).map((item, index): StaticGrant => {
      const path = atIndex(sitesField, index);
      const entry = readObject(item, path);
      checkFields(entry, ['id', 'type', 'fields', 'read'], path);
      const id = readNonEmptyString(entry.id, atField(path, 'id'));
      if (ids.has(id) || id.startsWith('[')) fail(atField(path, 'id'), '节点标识重复或占用动态标识');
      ids.add(id);
      const grant = readGrant(entry, path, false);
      const control = componentMetadata[grant.type].control;
      const read = Object.hasOwn(entry, 'read') ? readName(entry.read, atField(path, 'read')) : undefined;
      if (read !== undefined) {
        if (control?.event !== 'onChange' || !grant.fields.includes(control.prop)) {
          fail(atField(path, 'read'), '只有可写的受控字段可以声明读取状态');
        }
        lookupState(read, states, atField(path, 'read'));
      }
      if (control) {
        const change = control.event === 'onChange';
        controls.set(id, change ? { prop: control.prop, kind: control.kind, read,
          derived: !read && grant.fields.includes(control.prop), site: path } : { site: path });
      }
      return { id, ...grant, ...(read && { read }) };
    });
    if (!sites.length || sites.length > maxTemplateNodes) fail(sitesField, '静态节点数量不合法');
    const bindings = readBindings(data.bindings, atField(site, 'bindings'), controls, states, ids);
    const regionsField = atField(site, 'regions');
    const regions = readArray(data.regions, regionsField).map((item, index) => {
      const path = atIndex(regionsField, index);
      const entry = readObject(item, path);
      checkFields(entry, ['id', 'sites'], path);
      const id = readNonEmptyString(entry.id, atField(path, 'id'));
      if (ids.has(id)) fail(atField(path, 'id'), '重复区域标识');
      ids.add(id);
      const list = atField(path, 'sites');
      const grants = readArray(entry.sites, list).map((value, i) => {
        const location = atIndex(list, i);
        const raw = readObject(value, location);
        checkFields(raw, ['type', 'fields', 'writes', 'transaction'], location);
        const grant = readGrant(raw, location, true);
        if (componentMetadata[grant.type].control) {
          return { ...grant, ...readTransaction(raw, location), writes: readStateWrites(raw.writes, states, atField(location, 'writes')) };
        }
        if (Object.hasOwn(raw, 'transaction') || Object.hasOwn(raw, 'writes')) fail(atField(location, 'writes'), '非控件不得声明写入权限');
        return grant;
      });
      if (grants.length > maxTemplateNodes) fail(list, '动态节点声明超限');
      return { id, sites: grants };
    });
    return { ok: true, program: {
      schemaVersion: 2, answerId, version, states, source, outputs: [...outputs], collections, sites, regions, bindings,
    } };
  } catch (error) {
    if (error instanceof ValidationError) return { ok: false, error: error.diagnostic };
    throw error;
  }
}
