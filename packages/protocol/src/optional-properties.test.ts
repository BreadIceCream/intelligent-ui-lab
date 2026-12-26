// @vitest-environment node

import { describe, expect, test } from 'vitest';
import { componentTypes, validateTree } from './index';

type Case = {
  base: Record<string, unknown>;
  overrides: Record<string, unknown>;
  defaults?: Record<string, unknown>;
};

const control = { label: '输入', onChange: 'event_1' };
const choiceControl = { ...control, value: '浅色', options: ['浅色', '深色'] };
const enabled = { disabled: false };
const range = { ...enabled, min: 0, max: 100 };
const chart = { label: '费用', labels: ['车费'], values: [10] };

const cases: Record<(typeof componentTypes)[number], Case> = {
  Box: { base: {}, overrides: { padding: 'none', gap: 'lg', align: 'start', radius: 'none', surface: 'subtle', border: false } },
  Card: { base: {}, overrides: { padding: 'lg', gap: 'none', align: 'end', radius: 'lg', surface: 'default', border: true } },
  Row: { base: {}, overrides: { padding: 'lg', gap: 'none', align: 'center', justify: 'between', wrap: false } },
  Grid: { base: {}, overrides: { padding: 'none', gap: 'lg', columns: 4 } },
  Text: { base: { content: '文本', color: 'secondary' }, overrides: { size: 'lg', weight: 'semibold', align: 'end' } },
  Heading: { base: { content: '标题' }, overrides: { level: 3, align: 'center' } },
  Markdown: { base: { content: '# 标题' }, overrides: { density: 'compact' } },
  Divider: { base: {}, overrides: { variant: 'dashed', weight: 'thick' } },
  List: { base: {}, defaults: { ordered: false }, overrides: { density: 'regular', marker: 'none' } },
  Disclosure: { base: { label: '展开详情' }, defaults: { defaultOpen: false }, overrides: { variant: 'card', size: 'sm' } },
  Image: { base: { asset: 'alpine', alt: '群山' }, defaults: { aspectRatio: '16:9', fit: 'cover' }, overrides: { radius: 'sm', width: 'third' } },
  Icon: { base: { name: 'check', label: '已完成' }, overrides: { size: 'sm', color: 'primary' } },
  Avatar: { base: { name: '李雨' }, overrides: { size: 'lg', shape: 'square' } },
  Badge: { base: { content: '警告' }, defaults: { tone: 'neutral' }, overrides: { size: 'md', variant: 'outline' } },
  CodeBlock: { base: { code: '<p>示例</p>' }, overrides: { wrap: true, size: 'sm' } },
  Table: {
    base: { caption: '表格', columns: ['花费'], rows: [['车费']] }, overrides: { density: 'compact', striped: false, align: 'center' },
  },
  BarChart: { base: chart, overrides: { tone: 'accent', showGrid: false } },
  LineChart: { base: chart, overrides: { tone: 'neutral', showGrid: true } },
  Value: { base: { value: 2 }, defaults: { scale: 1, offset: 0, precision: 2 }, overrides: { size: 'lg', weight: 'medium' } },
  Progress: { base: { label: '进度', value: 50 }, overrides: { size: 'sm', tone: 'accent' } },
  Button: {
    base: { label: '记录', onClick: 'event_1' }, defaults: enabled,
    overrides: { size: 'md', variant: 'ghost', icon: 'clock', fullWidth: false },
  },
  Slider: { base: { ...control, value: 40 }, defaults: range, overrides: { size: 'lg', tone: 'accent', step: 0.25 } },
  Stepper: { base: { ...control, value: 40 }, defaults: range, overrides: { size: 'lg' } },
  Checkbox: { base: { ...control, checked: false }, defaults: enabled, overrides: { size: 'sm' } },
  Switch: { base: { ...control, checked: true }, defaults: enabled, overrides: { size: 'md' } },
  Input: { base: { ...control, value: '中文' }, defaults: enabled, overrides: { size: 'lg' } },
  Select: { base: choiceControl, defaults: enabled, overrides: { size: 'sm' } },
  Textarea: { base: { ...control, value: '第一行\n第二行' }, defaults: enabled, overrides: { size: 'sm', rows: 12 } },
  RadioGroup: { base: choiceControl, defaults: enabled, overrides: { size: 'lg', orientation: 'horizontal' } },
  SegmentedControl: { base: choiceControl, defaults: enabled, overrides: { size: 'md', fullWidth: true } },
};

const containers = new Set<string>(['Box', 'Card', 'Row', 'Grid', 'List', 'Disclosure']);

function node(type: keyof typeof cases, props: Record<string, unknown>) {
  const leaf = { id: type, type, props };
  return containers.has(type) ? { ...leaf, children: [] } : leaf;
}

describe('可选语义属性', () => {
  test.each(componentTypes)('%s 保留合法覆盖，省略时不添加字段', (type) => {
    const { base, overrides, defaults } = cases[type];
    const original = node(type, base);
    const oldProps = { ...base, ...defaults };
    expect(validateTree(original)).toStrictEqual({ ok: true, tree: node(type, oldProps) });
    const updated = node(type, { ...base, ...overrides });
    const result = validateTree(updated);
    expect(result).toStrictEqual({ ok: true, tree: node(type, { ...oldProps, ...overrides }) });
    expect(validateTree(JSON.parse(JSON.stringify(updated)))).toStrictEqual(result);
  });

  test.each([
    { type: 'Box', field: 'align', value: 'left', cause: 'start 或 center 或 end' },
    { type: 'Box', field: 'surface', value: 'url(x)', cause: 'default 或 subtle' },
    { type: 'Box', field: 'border', value: '1px', cause: '布尔值' },
    { type: 'Card', field: 'radius', value: 4, cause: 'none 或 sm' },
    { type: 'Row', field: 'justify', value: 'space-between', cause: 'between' },
    { type: 'Row', field: 'wrap', value: 'yes', cause: '布尔值' },
    { type: 'Grid', field: 'columns', value: 0, cause: '1 或 2 或 3 或 4' },
    { type: 'Grid', field: 'columns', value: '3', cause: '1 或 2 或 3 或 4' },
    { type: 'Grid', field: 'align', value: 'center', cause: '未声明' },
    { type: 'Text', field: 'size', value: '14px', cause: 'sm 或 md 或 lg' },
    { type: 'Text', field: 'weight', value: 'bold', cause: 'normal 或 medium 或 semibold' },
    { type: 'Text', field: 'color', value: 'accent', cause: 'primary 或 secondary' },
    { type: 'Heading', field: 'level', value: 'h3', cause: '1 或 2 或 3' },
    { type: 'Heading', field: 'level', value: 1.5, cause: '1 或 2 或 3' },
    { type: 'Markdown', field: 'density', value: 'cozy', cause: 'compact 或 regular' },
    { type: 'Divider', field: 'variant', value: 'dotted', cause: 'solid 或 dashed' },
    { type: 'Divider', field: 'weight', value: 'semibold', cause: 'thin 或 thick' },
    { type: 'List', field: 'marker', value: 'outside', cause: 'default 或 none' },
    { type: 'Disclosure', field: 'variant', value: 'raised', cause: 'plain 或 card' },
    { type: 'Image', field: 'width', value: '35%', cause: 'full 或 half 或 third' },
    { type: 'Icon', field: 'color', value: 'red', cause: 'primary 或 secondary' },
    { type: 'Avatar', field: 'shape', value: 'oval', cause: 'circle 或 square' },
    { type: 'Badge', field: 'tone', value: 'accent', cause: 'neutral 或 success 或 warning' },
    { type: 'Badge', field: 'variant', value: 'solid', cause: 'soft 或 outline' },
    { type: 'CodeBlock', field: 'wrap', value: 1, cause: '布尔值' },
    { type: 'Table', field: 'striped', value: null, cause: '布尔值' },
    { type: 'LineChart', field: 'showGrid', value: undefined, cause: '布尔值' },
    { type: 'BarChart', field: 'tone', value: 'warning', cause: 'neutral 或 accent' },
    { type: 'Button', field: 'variant', value: 'danger', cause: 'primary 或 secondary 或 ghost' },
    { type: 'Button', field: 'icon', value: 'https://example.invalid/icon.svg', cause: 'calendar' },
    { type: 'Button', field: 'fullWidth', value: 'yes', cause: '布尔值' },
    { type: 'Textarea', field: 'rows', value: 1, cause: '2 到 12 之间的整数' },
    { type: 'Textarea', field: 'rows', value: 2.5, cause: '2 到 12 之间的整数' },
    { type: 'Textarea', field: 'rows', value: 13, cause: '2 到 12 之间的整数' },
    { type: 'Input', field: 'rows', value: 4, cause: '未声明' },
    { type: 'Stepper', field: 'step', value: 1, cause: '未声明' },
    { type: 'RadioGroup', field: 'orientation', value: 'sideways', cause: 'horizontal 或 vertical' },
    { type: 'SegmentedControl', field: 'fullWidth', value: 0, cause: '布尔值' },
  ] as const)('$type 拒绝无效 $field', ({ type, field, value, cause }) => {
    const result = validateTree(node(type, { ...cases[type].base, [field]: value }));
    expect(result).toEqual({
      ok: false, error: { path: `$.props.${field}`, nodeId: type, message: expect.stringContaining(cause) },
    });
  });

  test('嵌套数值字段的诊断仍指向原节点', () => {
    const input = { ...node('Grid', { columns: 2 }), children: [node('Textarea', { ...cases.Textarea.base, rows: 30 })] };
    expect(validateTree(input)).toEqual({
      ok: false,
      error: { path: '$.children[0].props.rows', nodeId: 'Textarea', message: '必须是 2 到 12 之间的整数' },
    });
  });
});

describe('Slider.step', () => {
  test.each([
    { step: 10, min: 5, max: 25, value: 15 },
    { step: 0.1, min: 0, max: 1, value: 0.1 + 0.2 },
    { step: 0.1, min: -0.35, max: 0.25, value: -0.15 },
    { step: 1e308, min: -1e308, max: 1e308, value: 0 },
    { step: 1e-308, min: 0, max: 1e308, value: 1 },
    { step: Number.MIN_VALUE, min: 0, max: 2 * Number.MIN_VALUE, value: Number.MIN_VALUE },
  ])('接受可达的 $value 与 $max，步长 $step', (props) => {
    const input = node('Slider', { ...control, ...props });
    expect(validateTree(input)).toStrictEqual({ ok: true, tree: node('Slider', { ...input.props, ...enabled }) });
  });

  test.each([
    { props: { step: undefined }, field: 'step', cause: '有限数值' },
    { props: { step: '2' }, field: 'step', cause: '有限数值' },
    { props: { step: Infinity }, field: 'step', cause: '有限数值' },
    { props: { step: NaN }, field: 'step', cause: '有限数值' },
    { props: { step: 0 }, field: 'step', cause: '大于 0' },
    { props: { step: -1 }, field: 'step', cause: '大于 0' },
    { props: { step: 3, value: 21 }, field: 'max', cause: '按步长到达' },
    { props: { step: 2, value: 21 }, field: 'value', cause: '按步长到达' },
    { props: { step: 10, min: 5, max: 25, value: 20 }, field: 'value', cause: '按步长到达' },
    { props: { step: 0.2, min: 0, max: 0.6, value: 0.55 }, field: 'value', cause: '按步长到达' },
    { props: { step: 3, min: 0, max: 1e308, value: 0 }, field: 'max', cause: '按步长到达' },
    { props: { step: 3, min: 1e16, max: 1e16 + 6, value: 1e16 + 2 }, field: 'value', cause: '按步长到达' },
  ])('定位非法 $field', ({ props, field, cause }) => {
    const input = node('Slider', { ...cases.Slider.base, ...props });
    expect(validateTree(input)).toEqual({
      ok: false, error: { path: `$.props.${field}`, nodeId: 'Slider', message: expect.stringContaining(cause) },
    });
  });
});
