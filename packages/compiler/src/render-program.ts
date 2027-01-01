import { renderSites, type ProgramSnapshot, type SiteNode } from '@iui/protocol';

// 用户表达式已由 Babel 生成到计算段和视图段。这里只发出固定工厂调用，
// 节点引用共享字段表，避免重复导出长文本、图表数据和用户输入。
export function compileRender(program: Pick<ProgramSnapshot, 'targets' | 'views'> & { root: SiteNode }): string {
  const sites = renderSites(program);
  const lines = ['const $values = compute();'];
  let cursor = 0;
  function emit() {
    const index = cursor++;
    const { node, fields, slots } = sites[index];
    lines.push('node(' + index + ');');
    const conditional = node.type === 'Show';
    if (conditional) {
      const binding = fields.find(field => field.prop === 'when');
      const when = !binding ? String(node.props.when !== false)
        : binding.state !== undefined ? 'state[' + JSON.stringify(binding.state) + ']'
        : '$values[' + JSON.stringify(binding.output) + ']';
      lines.push('if (' + when + ' !== false) {');
    }
    let slot = 0;
    const children = node.children?.length ?? 0;
    for (let i = 0; i <= children; i++) {
      while (slot < slots.length && program.views![slots[slot]].index === i) {
        lines.push('view(' + slots[slot++] + ');');
      }
      if (i < children) emit();
    }
    if (conditional) lines.push('}');
  }
  emit();
  lines.push('return $values;');
  return lines.join('\n');
}
