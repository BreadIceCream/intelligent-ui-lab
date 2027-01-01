import { collectionOutputKinds, renderSites, type RenderSite, type ProgramSnapshot, type StateValue } from '@iui/protocol';
import { ViewError, type Draft } from './dynamic-views';
import type { CollectionOutputKinds, OutputValues, Values } from './engine';

// 不在宿主执行或解析源代码。各段均在同一次有预算的 QuickJS 调用中运行。
// 延迟调用视图，保证隐藏分支不会运行。静态资源和事件能力不进入客体。
function linkRender(program: ProgramSnapshot) {
  const views = program.views ?? [];
  const names = views.map((_, i) => '$ui.view.' + i);
  const frame = '$ui.nodes';
  const outputs = [...program.outputs, frame, ...names];
  const kinds: Record<string, CollectionOutputKinds[string]> = collectionOutputKinds(program);
  kinds[frame] = 'number[]';
  for (const name of names) kinds[name] = 'data';
  const source = [
    'function compute(){', program.source, '}',
    'const $views = [', ...views.map(v => '()=>{\n' + v.source + '\n},'), '];',
    'const $nodes = [], $slots = [];',
    'function node(site){ $nodes.push(site); }',
    // 分段结果与最终输出采用相同的数据属性边界。直接取 .view 会执行访问器。
    'function view(i){',
    '  const field = Object.getOwnPropertyDescriptor($views[i](), "view");',
    '  if (!field?.enumerable || !Object.hasOwn(field,"value")) throw new TypeError();',
    '  $slots[i] = field.value;',
    '}',
    'const $result = (()=>{', program.render, '})();',
    '$result["$ui.nodes"] = $nodes;',
    'for(let i=0;i<$views.length;i++) $result["$ui.view."+i] = i in $slots ? $slots[i] : false;',
    'return $result;',
  ].join('\n');
  return { source, outputs, kinds, frame, names };
}

type Module = { sites: RenderSite[]; linked?: ReturnType<typeof linkRender> };
const modules = new WeakMap<ProgramSnapshot, Module>();

// 控制器只冻结完整复核且已提交的版本。跨操作复用模块，绝不缓存状态或求值结果。
export function prepareRender(program: ProgramSnapshot): Module {
  const cached = modules.get(program);
  if (cached) return cached;
  const module = { sites: renderSites(program), linked: program.render ? linkRender(program) : undefined };
  if (Object.isFrozen(program)) modules.set(program, module);
  return module;
}

type Track = (node: Draft, names: readonly string[]) => void;

/** 组件站点按先序编号。客体无法改写组件类型、常量、事件和父子关系。 */
export function readRender(
  program: ProgramSnapshot, state: Readonly<Values>, { linked, sites }: Module,
  result: OutputValues, track?: Track,
) {
  const records = linked && result[linked.frame];
  if (linked && !Array.isArray(records)) throw new ViewError('渲染结果缺少节点序列');
  const outputs: OutputValues = Object.create(null);
  for (const name of program.outputs) outputs[name] = result[name];
  const nodes: Array<Draft | undefined> = [];
  let cursor = 0;
  for (const [index, { node, fields, parent }] of sites.entries()) {
    const owner = nodes[parent];
    if (index && (!owner || (owner.type === 'Show' && owner.props.when === false))) continue;
    if (Array.isArray(records) && records[cursor++] !== index) {
      throw new ViewError('渲染节点顺序不符合声明');
    }
    const draft: Draft = { id: node.id, type: node.type, props: { ...node.props } };
    if (node.children) draft.children = [];
    for (const target of fields) {
      draft.props[target.prop] = target.state === undefined ? outputs[target.output] : state[target.state];
    }
    if (fields.length) track?.(draft, fields.map(t => t.prop));
    nodes[index] = draft;
    owner?.children!.push(draft);
  }
  if (Array.isArray(records) && cursor !== records.length) throw new ViewError('渲染结果包含未授权的节点');
  const slots: StateValue[] | undefined = linked?.names.map(name => result[name]);
  return { root: nodes[0]!, outputs, slots };
}
