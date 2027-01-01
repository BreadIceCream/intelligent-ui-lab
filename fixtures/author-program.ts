import { publishProgram, type ProgramPlan, type ProgramSnapshot, type UINode } from '../packages/protocol/src/index';

export type SampleNode = {
  id: string;
  type: UINode['type'];
  props: Record<string, unknown>;
  children?: SampleNode[];
};

/** 仅用于编写仓库内的固定程序与故障样本，不能导入外部内容。 */
export function authorProgram(plan: Omit<ProgramPlan, 'root'> & { root: SampleNode }): ProgramSnapshot {
  if (plan.views?.length) throw Error('动态 JSX 样本请使用 SourceCompiler 生成');
  function element(node: SampleNode): string {
    const props = new Map(Object.entries(node.props).map(([key, value]) => [key, JSON.stringify(value)]));
    for (const target of plan.targets) if (target.nodeId === node.id) {
      props.set(target.prop, target.state !== undefined ? 'state[' + JSON.stringify(target.state) + ']'
        : '$values[' + JSON.stringify(target.output) + ']');
    }
    const pairs = [...props].map(([key, code]) => '[' + JSON.stringify(key) + ']:' + code);
    const children = node.children && '[' + node.children.map(element).join(',') + ']';
    return '{id:' + JSON.stringify(node.id) + ',type:' + JSON.stringify(node.type) +
      ',props:{' + pairs.join(',') + '}' + (children ? ',children:' +
        (node.type === 'Show' ? '(' + props.get('when') + '===false ? [] : ' + children + ')' : children) : '') + '}';
  }
  const source = ['const $values=(()=>{', plan.source, '})();', '$values.$ui=' + element(plan.root) + ';', 'return $values;'].join('\n');
  return publishProgram(plan as ProgramPlan, source);
}
