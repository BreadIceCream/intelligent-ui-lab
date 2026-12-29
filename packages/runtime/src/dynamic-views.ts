import { componentMetadata, type DynamicView, type ProgramSnapshot, type StateValue, type UINode } from '@iui/protocol';

type Binding = ProgramSnapshot['bindings'][number];
export type ViewBinding = Binding & { target: string };
export type Draft = { id: string; type: UINode['type']; props: Record<string, unknown>; children?: Draft[] };
type Path = Array<[number, string | null]>;

function record(value: StateValue): value is Record<string, StateValue> {
  return typeof value === 'object' && !Array.isArray(value) && value !== null;
}

export class ViewError extends Error {}

export function bindingViewId(binding: ViewBinding): string {
  // 仅供宿主读取 viewBuilder 生成的实例标识。
  const [viewId] = JSON.parse(binding.nodeId) as [string, Path];
  return viewId;
}

// 快照只保存静态位置。执行结果仅能提供模板编号、稳定键、绑定值和子项。
export function viewBuilder(
  root: Draft, prior: ReadonlyMap<string, ViewBinding>, nextEvent: () => string,
  trackProps?: (node: Draft, names: readonly string[]) => void,
) {
  const parents = new Map<string, Draft>();
  const bindings = new Map<string, ViewBinding>();
  const slots = new Map<Draft, Map<number, Draft[]>>();
  let count = 0;
  function index(node: Draft) {
    count++;
    if (node.type === 'Show' && node.props.when === false) return;
    parents.set(node.id, node);
    node.children?.forEach(index);
  }
  index(root);

  function expand(view: DynamicView, data: StateValue, path: Path): Draft[] {
    if (!Array.isArray(data)) throw new ViewError('动态子项必须是数组');
    const keys = new Set<string>();
    const sites = new Set<number>();
    return data.map(item => {
      if (++count > 1024) throw new ViewError('展开后最多 1024 个节点');
      if (!record(item) || Object.keys(item).some(name => !['site', 'key', 'props', 'children'].includes(name))) {
        throw new ViewError('动态子项格式不正确');
      }
      const { site, key, props, children } = item;
      if (typeof site !== 'number' || !Number.isSafeInteger(site) || !view.templates[site]) {
        throw new ViewError('动态组件没有对应模板');
      }
      if (key !== undefined && (typeof key !== 'string' || !key.trim() || key.length > 128)) {
        throw new ViewError('列表 key 必须是 1–128 个字符');
      }
      if (key === undefined ? sites.has(site) : keys.has(key)) throw new ViewError('同层列表需要唯一且稳定的 key');
      if (key === undefined) sites.add(site);
      else keys.add(key);
      const template = view.templates[site];
      const definition = componentMetadata[template.type];
      if (!record(props) || Object.keys(props).length !== template.dynamic.length ||
          !template.dynamic.every(name => Object.hasOwn(props, name))) throw new ViewError('动态属性不符合模板声明');
      const branch: Path = [...path, [site, key ?? null]];
      const target = JSON.stringify(branch);
      const id = JSON.stringify([view.id, branch]);
      const node: Draft = { id, type: template.type, props: { ...template.props, ...props } };
      if (definition.control) {
        const writes = template.writes;
        if (!writes?.length) throw new ViewError('控件未声明写入权限');
        const eventId = prior.get(id)?.eventId ?? nextEvent();
        node.props[definition.control.event] = eventId;
        bindings.set(id, { nodeId: id, eventId, target, state: writes[0], action: { source: view.source, writes } });
      }
      if (!Array.isArray(children) || (!definition.container && children.length)) throw new ViewError('子项与组件类型不匹配');
      if (definition.container) node.children = node.type === 'Show' && node.props.when === false ? [] : expand(view, children, branch);
      if (template.dynamic.length) trackProps?.(node, template.dynamic);
      return node;
    });
  }

  return {
    bindings,
    visible: (view: DynamicView) => parents.has(view.parentId),
    add(view: DynamicView, data: StateValue) {
      const parent = parents.get(view.parentId)!;
      const inserts = slots.get(parent) ?? new Map<number, Draft[]>();
      slots.set(parent, inserts);
      const current = inserts.get(view.index) ?? [];
      current.push(...expand(view, data, []));
      inserts.set(view.index, current);
    },
    finish() {
      for (const [parent, inserts] of slots) {
        const children = parent.children ?? [];
        parent.children = children.flatMap((child, index) => [...(inserts.get(index) ?? []), child]);
        parent.children.push(...(inserts.get(children.length) ?? []));
      }
    },
  };
}
