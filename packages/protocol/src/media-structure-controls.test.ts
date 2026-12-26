// @vitest-environment node

import { describe, expect, test } from 'vitest';
import { badgeTones, iconNames, imageAssets, validateTree } from './index';

function node(type: string, props: Record<string, unknown>, id = type) {
  return { id, type, props };
}

const control = { label: '选项设置', onChange: 'update_setting' };
const chart = { label: '预算', labels: ['车费', '午餐'], values: [72, 55], unit: '元' };
const table = { caption: '预算明细', columns: ['费用', '金额'], rows: [['车费', '72 元'], ['其他', '']] };

describe('新增布局与内容节点', () => {
  test('保留 Card、List 和 Disclosure 的嵌套次序并补齐布尔默认值', () => {
    const list = { ...node('List', {}), children: [node('Text', { content: '山湖步道' }), node('Divider', {})] };
    const disclosure = { ...node('Disclosure', { label: '路线' }), children: [list] };
    const card = { ...node('Card', { gap: 'md', padding: 'sm' }), children: [disclosure] };
    expect(validateTree(card)).toEqual({
      ok: true,
      tree: {
        ...card,
        children: [{ ...disclosure, props: { label: '路线', defaultOpen: false }, children: [{ ...list, props: { ordered: false } }] }],
      },
    });
  });

  test.each([
    { ...node('List', { ordered: true }), children: [] },
    { ...node('Disclosure', { label: '详情', defaultOpen: true }), children: [] },
    node('Image', { asset: 'coast', alt: '', aspectRatio: '1:1', fit: 'contain' }),
    node('Avatar', { name: '李雨' }),
    node('Badge', { content: '已确认', tone: 'success' }),
    node('CodeBlock', { code: '<p>这是普通文本</p>\n', language: 'html' }),
  ])('$type 保留显式数据', (input) => {
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test.each(imageAssets)('Image 接受本地资源 %s 并补齐比例与裁切默认值', (asset) => {
    const input = node('Image', { asset, alt: '步道路况' });
    expect(validateTree(input)).toEqual({
      ok: true, tree: { ...input, props: { ...input.props, aspectRatio: '16:9', fit: 'cover' } },
    });
  });

  test.each(iconNames)('Icon 接受注册图标 %s', (name) => {
    const input = node('Icon', { name, label: '旅行信息' });
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test.each(badgeTones)('Badge 接受注册色调 %s', (tone) => {
    const input = node('Badge', { content: '状态', tone });
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test('Badge 默认为 neutral', () => {
    const input = node('Badge', { content: '一日往返' });
    expect(validateTree(input)).toEqual({ ok: true, tree: { ...input, props: { ...input.props, tone: 'neutral' } } });
  });
});

describe('表格、图表及受限资源', () => {
  test.each([
    node('Table', table),
    node('Table', { ...table, rows: [] }),
    node('BarChart', chart),
    node('BarChart', { ...chart, values: [0, 0] }),
    node('LineChart', { label: '车费', labels: ['周一'], values: [0] }),
    node('LineChart', { ...chart, values: [0.2, Number.MAX_VALUE] }),
  ])('$type 接受有效数据', (input) => {
    const result = validateTree(input);
    expect(result).toEqual({ ok: true, tree: input });
    expect(validateTree(JSON.parse(JSON.stringify(input)))).toEqual(result);
  });

  test.each([
    { input: node('Card', {}), path: '$.children', cause: '数组' },
    { input: { ...node('List', { ordered: 'true' }), children: [] }, path: '$.props.ordered', cause: '布尔值' },
    { input: { ...node('Disclosure', { label: '路线', defaultOpen: null }), children: [] }, path: '$.props.defaultOpen', cause: '布尔值' },
    { input: { ...node('Disclosure', { label: '' }), children: [] }, path: '$.props.label', cause: '非空字符串' },
    { input: node('Image', { asset: 'https://example.invalid/external.jpg', alt: '远程图' }), path: '$.props.asset', cause: 'alpine 或 coast' },
    { input: node('Image', { asset: 'alpine', alt: '湖景', src: '/any-image' }), path: '$.props.src', cause: '未声明' },
    { input: node('Image', { asset: 'alpine', alt: '湖景', aspectRatio: '2:1' }), path: '$.props.aspectRatio', cause: '16:9 或 4:3 或 1:1' },
    { input: node('Image', { asset: 'alpine', alt: '湖景', fit: 'stretch' }), path: '$.props.fit', cause: 'cover 或 contain' },
    { input: node('Image', { asset: 'alpine' }), path: '$.props.alt', cause: '字符串' },
    { input: { ...node('Image', { asset: 'alpine', alt: '湖景' }), children: [] }, path: '$.children', cause: '可以包含子节点' },
    { input: node('Icon', { name: 'https://example.invalid/icon.svg', label: '外部图标' }), path: '$.props.name', cause: 'calendar' },
    { input: node('Icon', { name: 'check', label: '' }), path: '$.props.label', cause: '非空字符串' },
    { input: node('Avatar', { name: '李雨', src: '/avatar.jpg' }), path: '$.props.src', cause: '未声明' },
    { input: node('Badge', { content: '提醒', tone: 'red' }), path: '$.props.tone', cause: 'neutral 或 success 或 warning' },
    { input: node('CodeBlock', { code: () => '不合法数据' }), path: '$.props.code', cause: '字符串' },
    { input: node('CodeBlock', { code: 'print(1)', language: false }), path: '$.props.language', cause: '字符串' },
    { input: node('Table', { ...table, caption: '' }), path: '$.props.caption', cause: '非空字符串' },
    { input: node('Table', { ...table, columns: [] }), path: '$.props.columns', cause: '至少要有一项' },
    { input: node('Table', { ...table, rows: [['单一单元格']] }), path: '$.props.rows[0]', cause: '单元格数量' },
    { input: node('Table', { ...table, rows: [['费用', 50]] }), path: '$.props.rows[0][1]', cause: '字符串' },
    { input: node('BarChart', { ...chart, labels: [], values: [] }), path: '$.props.labels', cause: '至少要有一项' },
    { input: node('BarChart', { ...chart, labels: ['车费', false] }), path: '$.props.labels[1]', cause: '非空字符串' },
    { input: node('BarChart', { ...chart, values: [72] }), path: '$.props.values', cause: '数量必须与数据标签一致' },
    { input: node('LineChart', { ...chart, values: [72, NaN] }), path: '$.props.values[1]', cause: '有限数值' },
    { input: node('LineChart', { ...chart, values: [Infinity, 0] }), path: '$.props.values[0]', cause: '有限数值' },
    { input: node('LineChart', { ...chart, values: [72, -1] }), path: '$.props.values[1]', cause: '非负数值' },
  ])('$input.type 拒绝 $path 的非法输入', ({ input, path, cause }) => {
    expect(validateTree(input)).toEqual({
      ok: false, error: { path, nodeId: input.id, message: expect.stringContaining(cause) },
    });
  });
});

describe('新增交互控件和数值引用', () => {
  test.each([
    { type: 'Switch', props: { checked: false } },
    { type: 'Textarea', props: { value: '第一行\n第二行', placeholder: '备注' } },
    { type: 'RadioGroup', props: { value: '火车', options: ['高铁', '火车'] } },
    { type: 'SegmentedControl', props: { value: '浅色', options: ['浅色', '深色'] } },
    { type: 'Stepper', props: { value: 9, min: 1, max: 9 } },
  ])('$type 正常校验并补齐 disabled', ({ type, props }) => {
    const input = node(type, { ...control, ...props });
    expect(validateTree(input)).toEqual({
      ok: true, tree: { ...input, props: { ...input.props, disabled: false } },
    });
  });

  test.each([
    { type: 'Switch', props: { checked: 1 }, field: 'checked', cause: '布尔值' },
    { type: 'Textarea', props: { value: true }, field: 'value', cause: '字符串' },
    { type: 'RadioGroup', props: { value: '火车', options: ['高铁', '火车', '高铁'] }, field: 'options[2]', cause: '不能重复' },
    { type: 'SegmentedControl', props: { value: '系统', options: ['浅色', '深色'] }, field: 'value', cause: '与一个选项匹配' },
    { type: 'Stepper', props: { value: 1.5 }, field: 'value', cause: '安全整数' },
    { type: 'Stepper', props: { value: 10, min: -0.5 }, field: 'min', cause: '安全整数' },
    { type: 'Stepper', props: { value: 0, max: Number.MAX_SAFE_INTEGER + 1 }, field: 'max', cause: '安全整数' },
    { type: 'Stepper', props: { value: 10, min: 3, max: 3 }, field: 'max', cause: '小于最大值' },
    { type: 'Stepper', props: { value: 101 }, field: 'value', cause: '0 到 100' },
  ])('$type 定位无效字段 $field', ({ type, props, field, cause }) => {
    expect(validateTree(node(type, { ...control, ...props }))).toEqual({
      ok: false, error: { path: `$.props.${field}`, nodeId: type, message: expect.stringContaining(cause) },
    });
  });

  test('Stepper 补齐范围默认值，Slider 仍支持非整数', () => {
    const input = node('Stepper', { ...control, value: 0 });
    expect(validateTree(input)).toEqual({
      ok: true, tree: { ...input, props: { ...input.props, min: 0, max: 100, disabled: false } },
    });
    expect(validateTree(node('Slider', { ...control, value: 0.5, max: 1.5 })).ok).toBe(true);
  });

  test('Value 可以前向引用嵌套的 Stepper，并校验端点换算', () => {
    const reading = node('Value', { source: 'Stepper', scale: 168, unit: '元' });
    const stepper = node('Stepper', { ...control, min: 0, max: 8, value: 0, disabled: true });
    const children = [{ ...node('Card', {}), children: [stepper] }];
    const input = { ...node('Box', {}), children: [reading, ...children] };
    expect(validateTree(input)).toEqual({
      ok: true,
      tree: { ...input, children: [{ ...reading, props: { ...reading.props, offset: 0, precision: 2 } }, ...children] },
    });
    const overflow = { ...input, children: [{ ...reading, props: { ...reading.props, scale: Number.MAX_VALUE } }, ...children] };
    expect(validateTree(overflow)).toEqual({
      ok: false,
      error: { path: '$.children[0].props.source', nodeId: 'Value', message: expect.stringContaining('换算结果') },
    });
  });
});
