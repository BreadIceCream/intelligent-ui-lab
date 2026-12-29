import { expect, it } from 'vitest';
import { componentMetadata, componentTypes, type ComponentField } from '../packages/protocol/src';

function appendFields(rows: string[], fields: [string, ComponentField][]) {
  rows.push('| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |', '| --- | --- | --- | --- | --- | --- |');
  for (const [key, field] of fields) {
    const domain = field.values?.join(' / ') ?? field.kind;
    const initial = field.defaultValue === undefined ? '—' : `\`${JSON.stringify(field.defaultValue)}\``;
    const rule = field.rule?.replaceAll('|', '\\|') ?? '—';
    rows.push(`| \`${key}\` | ${domain} | ${field.required ? '是' : '否'} | ${initial} | ${field.target ? '是' : '否'} | ${rule} |`);
  }
  rows.push('');
}

it('publishes the component reference from Shared', async () => {
  const rows = [
    '# 基础组件参考',
    '',
    '本页由 Shared 组件目录生成。修改元数据后，在项目根目录运行 `pnpm test fixtures/component-reference.test.ts -u` 更新。',
    '',
    '各组件的属性表按模型可用的 JSX 列出。静态组件树有差异时另列说明。“可绑定”表示允许把状态或计算结果用于这个属性。默认值只列协议补齐的行为值，省略的外观参数由客户端主题和组件处理。事件说明列出源文中的回调属性，编译后以事件标识传递。',
    '',
    componentTypes.map(type => `[${type}](#${type.toLowerCase()})`).join(' · '),
    '',
  ];
  for (const name of componentTypes) {
    const { container, use, fields, jsxFields, control } = componentMetadata[name];
    rows.push(`## ${name}`, '', `${container ? '容器' : '叶节点'}。 ${use}`, '');
    if (control) {
      rows.push(control.event === 'onClick' ? '点击事件为 `onClick`，无载荷。'
        : `受控属性为 \`${control.prop}\`，\`onChange\` 接收 \`${control.kind}\`。`, '');
    }
    appendFields(rows, Object.entries(jsxFields));
    const differences = Object.entries(fields).filter(([key, field]) => jsxFields[key] !== field);
    if (differences.length) {
      rows.push('**静态组件树的差异**', '', '静态树使用下表中的要求替代上表的同名字段。仅在下表出现的属性不能用于 JSX。', '');
      appendFields(rows, differences);
    }
  }
  await expect(rows.join('\n')).toMatchFileSnapshot('../docs/component-reference.md');
});
