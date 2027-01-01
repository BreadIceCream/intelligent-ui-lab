import { generate } from '@babel/generator';
import { valueToNode } from '@babel/types';
import type { DynamicView, ProgramPlan, UINode } from '@iui/protocol';
import { maxTemplateDepth, maxTemplateNodes } from './identity';

const nodeFactory = `let $iuiNodes = 0;
function $iuiNode(id, type, props, children) {
  if (++$iuiNodes > ${maxTemplateNodes}) throw new TypeError("展开后最多 ${maxTemplateNodes} 个节点");
  return children === undefined ? { id, type, props } : { id, type, props, children };
}`;

function elementFactory(dynamic: boolean): string {
  return `function $iuiCreateElement(site, type, key, props, children, event) {
  const items = children ? (type === "Show" && props.when === false ? [] : children()) : undefined;${dynamic ? `
  if (typeof site === "number") {
    const reference = Object.freeze(Object.create(null));
    $iuiRecords.set(reference, { site, type, key, props, children: items, event });
    return reference;
  }` : ''}
  return $iuiNode(site, type, props, items);
}`;
}

// 回调与节点句柄只在客体内存中存在。区域把句柄展开成可序列化的完整子树。
const dynamicRegions = `const $iuiRecords = new Map();
const $iuiTarget = state.$target;
let $iuiSelected;
let $iuiAllowed;
let $iuiDrafts;

function $iuiRegion(region, inlineSites, value) {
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
      const record = $iuiRecords.get(value);
      if (!record || depth > ${maxTemplateDepth}) throw new TypeError("动态子项无效或超限");
      const site = record.site < 0 ? inlineSites - 1 - record.site : record.site;
      let key = null;
      if (record.key) {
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
      const next = [...path, [site, key]];
      const id = JSON.stringify([region, next]);
      if (id === $iuiTarget) $iuiSelected = record.event;
      const node = $iuiNode(id, record.type, record.props);
      if (record.children !== undefined) node.children = children(record.children, next, depth + 1);
      output.push(node);
    }
    for (const value of values) append(value, false, 0);
    return output;
  }
  return children([value], [], 1);
}

function $iuiWrite(name, change) {
  if (!$iuiAllowed || !$iuiAllowed.includes(name)) throw new TypeError("事件写入未授权状态");
  $iuiDrafts[name] = $iuiUpdate($iuiDrafts[name], change);
}

function $iuiRunEvent() {
  if (!$iuiSelected) throw new TypeError("动态事件目标不存在");
  const [writes, change, callback] = $iuiSelected;
  $iuiAllowed = writes;
  $iuiDrafts = Object.create(null);
  for (const name of writes) $iuiDrafts[name] = state[name];
  if (change) callback(state.$event);
  else callback();
  return $iuiDrafts;
}`;

export function renderSetup(dynamic: boolean): string[] {
  return [nodeFactory, ...(dynamic ? [dynamicRegions] : []), elementFactory(dynamic)];
}

/** 固定节点和区域以 JSX 顺序生成，动态区域直接嵌入同一词法作用域。 */
export function compileRender(plan: ProgramPlan, inlineSites: ReadonlyMap<string, number>): string {
  const targets = new Map<string, ProgramPlan['targets']>();
  for (const target of plan.targets) {
    const fields = targets.get(target.nodeId) ?? [];
    fields.push(target);
    targets.set(target.nodeId, fields);
  }
  const regions = new Map<string, DynamicView[]>();
  for (const region of plan.views ?? []) {
    const children = regions.get(region.parentId) ?? [];
    children.push(region);
    regions.set(region.parentId, children);
  }

  function element(node: UINode): string {
    const fields = new Map(Object.entries(node.props).map(([name, value]) => [
      name, generate(valueToNode(value), { compact: true, jsescOption: { minimal: true } }).code,
    ]));
    for (const { prop, state, output } of targets.get(node.id) ?? []) {
      fields.set(prop, state === undefined ? `$iuiValues[${JSON.stringify(output)}]` :
        `$iuiState[${JSON.stringify(state)}]`);
    }
    const props = Array.from(fields, ([name, value]) => `${JSON.stringify(name)}:${value}`).join(',');
    const args = [JSON.stringify(node.id), JSON.stringify(node.type), 'null', '{' + props + '}'];

    if (node.children) {
      const children: string[] = [];
      const slots = regions.get(node.id) ?? [];
      let next = 0;
      for (let index = 0; index <= node.children.length; index++) {
        while (slots[next]?.index === index) {
          const region = slots[next++];
          children.push(`...$iuiRegion(${JSON.stringify(region.id)},${inlineSites.get(region.id)},(${region.source}))`);
        }
        if (index < node.children.length) children.push(element(node.children[index]));
      }
      args.push('()=>[' + children.join(',') + ']');
    }
    return '$iuiCreateElement(' + args.join(',') + ')';
  }
  return element(plan.root);
}
