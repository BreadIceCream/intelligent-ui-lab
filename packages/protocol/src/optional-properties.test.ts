// @vitest-environment node

import { describe, expect, test } from 'vitest';
import { componentMetadata, componentTypes, validateTree } from './index';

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
  Box: { base: {}, overrides: { padding: 'none', gap: 'lg', align: 'start', radius: 'none', surface: 'success', border: false } },
  Card: { base: {}, overrides: { padding: 'lg', gap: 'none', align: 'end', radius: 'lg', surface: 'warning', border: true, title: '分组标题' } },
  Row: { base: {}, overrides: { padding: 'lg', gap: 'none', align: 'center', justify: 'between', wrap: false } },
  Grid: { base: {}, overrides: { padding: 'none', gap: 'lg', columns: 4 } },
  Text: { base: { content: '文本', color: 'secondary' }, overrides: { size: 'lg', weight: 'semibold', align: 'end' } },
  Heading: { base: { content: '标题' }, overrides: { level: 3, align: 'center' } },
  Markdown: { base: { content: '# 标题' }, overrides: { density: 'compact' } },
  Divider: { base: {}, overrides: { variant: 'dashed', weight: 'thick' } },
  List: { base: {}, defaults: { ordered: false }, overrides: { density: 'regular', marker: 'none' } },
  Disclosure: { base: { label: '展开详情' }, defaults: { defaultOpen: false }, overrides: { variant: 'card', size: 'sm' } },
  Image: { base: { asset: 'alpine', alt: '群山' }, defaults: { aspectRatio: '16:9', fit: 'cover' }, overrides: { radius: 'sm', width: 'third', loading: 'lazy' } },
  Icon: { base: { name: 'check', label: '已完成' }, overrides: { size: 'sm', color: 'primary', name: 'shield', tile: true } },
  Avatar: { base: { name: '李雨' }, overrides: { size: 'lg', shape: 'square' } },
  Badge: { base: { content: '提醒' }, defaults: { tone: 'neutral' }, overrides: { size: 'md', variant: 'outline', tone: 'info', dot: true } },
  CodeBlock: { base: { code: '<p>示例</p>' }, overrides: { wrap: true, size: 'sm' } },
  Table: {
    base: { caption: '表格', columns: ['花费'], rows: [['车费']] },
    overrides: { density: 'compact', striped: false, align: 'center', columnAligns: ['end'], emphasisColumn: 0, sortable: true },
  },
  BarChart: { base: chart, overrides: { tone: 'accent', showGrid: false } },
  LineChart: { base: chart, overrides: { tone: 'neutral', showGrid: true, seriesName: '今年', compareName: '去年', compareValues: [8] } },
  Value: {
    base: { value: 2 }, defaults: { scale: 1, offset: 0 },
    overrides: { precision: 2, size: 'lg', weight: 'medium', tone: 'success', prefix: '¥', emphasis: true },
  },
  Progress: { base: { label: '进度', value: 50 }, overrides: { size: 'sm', tone: 'violet', showLabel: false } },
  Button: {
    base: { label: '记录', onClick: 'event_1' }, defaults: enabled,
    overrides: { size: 'md', variant: 'ghost', icon: 'clock', fullWidth: false },
  },
  Slider: {
    base: { ...control, value: 40 }, defaults: range,
    overrides: { size: 'lg', tone: 'accent', step: 0.25, prefix: '¥', unit: '元', showBounds: true },
  },
  Stepper: { base: { ...control, value: 40 }, defaults: range, overrides: { size: 'lg' } },
  Checkbox: { base: { ...control, checked: false }, defaults: enabled, overrides: { size: 'sm', description: '出发前确认', strikeThrough: true } },
  Switch: { base: { ...control, checked: true }, defaults: enabled, overrides: { size: 'md' } },
  Input: { base: { ...control, value: '中文' }, defaults: enabled, overrides: { size: 'lg' } },
  Select: { base: choiceControl, defaults: enabled, overrides: { size: 'sm' } },
  Textarea: { base: { ...control, value: '第一行\n第二行' }, defaults: enabled, overrides: { size: 'sm', rows: 12, monospace: true } },
  RadioGroup: { base: choiceControl, defaults: enabled, overrides: { size: 'lg', orientation: 'horizontal' } },
  SegmentedControl: { base: choiceControl, defaults: enabled, overrides: { size: 'md', fullWidth: true } },
  DatePicker: {
    base: { ...control, value: '2000-02-29' }, defaults: enabled,
    overrides: { min: '0001-01-01', max: '9999-12-31', size: 'sm', disabled: true },
  },
  CopyButton: { base: { text: '纯文本' }, overrides: { label: '复制结果', variant: 'secondary', size: 'sm', disabled: true } },
  Link: { base: { label: '外部链接', href: 'https://example.org/path' }, overrides: { variant: 'outline', size: 'lg' } },
  Show: { base: { when: true }, overrides: { when: false } },
  Carousel: { base: { label: '轮播' }, defaults: { columns: 3 }, overrides: { columns: 1, gap: 'none' } },
  Formula: { base: { expression: '\\frac{a_1}{b}' }, overrides: { inline: true, size: 'lg' } },
  DonutChart: { base: chart, overrides: { values: [0], unit: '元', size: 'sm' } },
  Diagram: { base: { label: '流程', levels: [['起点'], ['终点']], edges: [['起点', '终点']] }, overrides: { tone: 'accent' } },
  GeoMap: { base: { label: '极点', labels: ['北极', '南极'], latitudes: [90, -90], longitudes: [-180, 180] }, overrides: { tone: 'neutral' } },
  Stack: { base: {}, defaults: { direction: 'column', wrap: false }, overrides: { direction: 'row', wrap: true, gap: 'sm', justify: 'between' } },
  Spacer: { base: {}, defaults: { size: 'md', orientation: 'vertical', grow: false }, overrides: { size: 'lg', orientation: 'horizontal', grow: true } },
  ScrollArea: { base: { label: '滚动' }, defaults: { height: 'md' }, overrides: { height: 'sm' } },
  AspectRatio: { base: {}, defaults: { ratio: '16:9' }, overrides: { ratio: '1:1' } },
  NumberInput: { base: { ...control, value: 2.5 }, defaults: range, overrides: { step: 0.5, prefix: '约', unit: '元' } },
  RangeSlider: { base: { ...control, value: [20, 80] }, defaults: range, overrides: { step: 2, prefix: '约', unit: '元', tone: 'accent', showBounds: true } },
  Combobox: { base: choiceControl, defaults: enabled, overrides: { placeholder: '搜索' } },
  MultiSelect: { base: { ...choiceControl, value: [] }, defaults: enabled, overrides: { value: ['浅色', '深色'], placeholder: '多选' } },
  Tabs: { base: choiceControl, defaults: { ...enabled, variant: 'line' }, overrides: { variant: 'pill', size: 'lg' } },
  Tooltip: { base: { label: '提示', content: '详细说明' }, defaults: { placement: 'top' }, overrides: { placement: 'right' } },
  Popover: { base: { label: '展开' }, defaults: { placement: 'bottom' }, overrides: { placement: 'left', title: '更多选项' } },
  Dialog: { base: { label: '查看', title: '详情' }, defaults: { size: 'md' }, overrides: { size: 'lg', description: '附加信息' } },
  Spinner: { base: { label: '等待' }, defaults: { size: 'md', tone: 'neutral' }, overrides: { size: 'sm', tone: 'accent' } },
  Skeleton: { base: { label: '等待' }, defaults: { size: 'md', lines: 3, animate: true }, overrides: { size: 'lg', lines: 5, animate: false } },
  Alert: { base: { content: '信息' }, defaults: { tone: 'neutral' }, overrides: { title: '提醒', tone: 'danger' } },
  AreaChart: { base: chart, overrides: { tone: 'accent', showGrid: false, unit: '元' } },
  ScatterChart: {
    base: { label: '坐标', labels: ['样本'], xValues: [-1], yValues: [0] },
    overrides: { xLabel: '月份', yLabel: '差额', tone: 'accent', showGrid: true },
  },
};

const containers = new Set<string>(['Box', 'Card', 'Row', 'Grid', 'List', 'Disclosure', 'Show', 'Carousel',
  'Stack', 'ScrollArea', 'AspectRatio', 'Tabs', 'Popover', 'Dialog']);

function node(type: keyof typeof cases, props: Record<string, unknown>) {
  const leaf = { id: type, type, props };
  if (!containers.has(type)) return leaf;
  const children = type === 'Tabs' && Array.isArray(props.options)
    ? props.options.map((_, index) => ({ id: `panel${index}`, type: 'Box', props: {}, children: [] })) : [];
  return { ...leaf, children };
}

describe('可选语义属性', () => {
  test.each([
    ['Row', { gap: 'xl' }], ['Box', { padding: 'xl' }],
    ['Text', { weight: 'bold' }], ['Text', { color: 'danger' }],
    ['Badge', { tone: 'accent' }], ['Badge', { variant: 'solid' }],
    ['BarChart', { tone: 'warning' }],
  ] as const)('%s 新增枚举在严格入口保留 %j', (type, values) => {
    const input = node(type, { ...cases[type].base, ...values });
    expect(validateTree(input)).toMatchObject({ ok: true, tree: { type, props: values } });
  });

  test('卡片标题和弹出层标题使用同一个非空文本契约', () => {
    expect(componentMetadata.Card.fields.title).toEqual(componentMetadata.Popover.fields.title);
    expect(componentMetadata.Card.fields.title).toMatchObject({ kind: 'string', required: false, target: 'string' });
    expect(validateTree(node('Box', { title: '其他容器没有标题字段' }))).toMatchObject({
      ok: false, error: { path: '$.props.title', message: '未声明的字段' },
    });
  });

  test.each(['', ' \n ', 1, null, undefined])('拒绝卡片标题 %j', title => {
    expect(validateTree(node('Card', { title }))).toMatchObject({
      ok: false, error: { path: '$.props.title', message: '必须是非空字符串' },
    });
  });

  test.each(componentTypes)('%s 目录提供可校验的必填字段范例', (type) => {
    const fields = componentMetadata[type].fields;
    const props = Object.fromEntries(Object.entries(fields)
      .filter(([, field]) => field.required)
      .map(([key, field]) => [key, field.sample]));
    const sources = componentMetadata[type].sources;
    if (sources) props[sources[0]] = fields[sources[0]].sample;
    expect(componentMetadata[type].container).toBe(containers.has(type));
    expect(validateTree(node(type, props)).ok).toBe(true);
  });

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
    { type: 'Text', field: 'weight', value: 'extrabold', cause: 'normal 或 medium 或 semibold' },
    { type: 'Text', field: 'color', value: 'fatal', cause: 'primary 或 secondary 或 accent 或 success 或 warning' },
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
    { type: 'Badge', field: 'tone', value: 'blue', cause: 'neutral 或 success 或 warning' },
    { type: 'Badge', field: 'variant', value: 'gradient', cause: 'soft 或 outline' },
    { type: 'CodeBlock', field: 'wrap', value: 1, cause: '布尔值' },
    { type: 'Table', field: 'striped', value: null, cause: '布尔值' },
    { type: 'LineChart', field: 'showGrid', value: undefined, cause: '布尔值' },
    { type: 'BarChart', field: 'tone', value: 'orange', cause: 'neutral 或 accent' },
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

describe('新增节点和数据形状', () => {
  test.each([
    { type: 'DatePicker', field: 'value', value: '0000-01-01' },
    { type: 'DatePicker', field: 'value', value: '1900-02-29' },
    { type: 'DatePicker', field: 'value', value: '2025-04-31' },
    { type: 'DatePicker', field: 'value', value: '2025-01-00' },
    { type: 'DatePicker', field: 'value', value: '2025-13-01' },
    { type: 'DatePicker', field: 'value', value: '2025-1-01' },
    { type: 'DatePicker', field: 'value', value: '2025-01-01\n' },
    { type: 'DatePicker', field: 'value', value: '10000-01-01' },
    { type: 'DatePicker', field: 'min', value: '2025-02-29' },
    { type: 'DatePicker', field: 'max', value: '2025-01-01T00:00:00Z' },
    { type: 'DatePicker', field: 'value', value: '2000-03-01', extra: { max: '2000-02-29' } },
    { type: 'DatePicker', field: 'value', value: '2000-02-28', extra: { min: '2000-02-29' } },
    { type: 'DatePicker', field: 'max', value: '2000-02-28', extra: { min: '2000-02-29' } },
    { type: 'Link', field: 'href', value: 'http://example.org/' },
    { type: 'Link', field: 'href', value: '//example.org/' },
    { type: 'Link', field: 'href', value: 'https:example.org' },
    { type: 'Link', field: 'href', value: 'https:///example.org' },
    { type: 'Link', field: 'href', value: 'https://?query=example.org' },
    { type: 'Link', field: 'href', value: 'https:///' },
    { type: 'Link', field: 'href', value: 'https://user:pass@example.org/' },
    { type: 'Link', field: 'href', value: 'https://@example.org/' },
    { type: 'Link', field: 'href', value: 'https://example.org\\@elsewhere.org/' },
    { type: 'Link', field: 'href', value: 'https://example.org/has space' },
    { type: 'Link', field: 'href', value: 'https://example.org/\tfoo' },
    { type: 'Link', field: 'href', value: ' https://example.org/' },
    { type: 'Link', field: 'href', value: 'javascript:alert(1)' },
    { type: 'DonutChart', field: 'values', value: [2, 3] },
    { type: 'DonutChart', field: 'values', value: [-1], invalid: 'values[0]' },
    { type: 'DonutChart', field: 'values', value: [Infinity], invalid: 'values[0]' },
    { type: 'LineChart', field: 'compareValues', value: [4], invalid: 'compareName' },
    { type: 'LineChart', field: 'compareName', value: '去年', invalid: 'compareValues' },
    { type: 'LineChart', field: 'compareValues', value: [1, 2], extra: { compareName: '去年' } },
    { type: 'Diagram', field: 'levels', value: [] },
    { type: 'Diagram', field: 'levels', value: [['起点'], []], invalid: 'levels[1]' },
    { type: 'Diagram', field: 'levels', value: [['起点'], ['起点']], invalid: 'levels[1][0]' },
    { type: 'Diagram', field: 'edges', value: [['起点']], invalid: 'edges[0]' },
    { type: 'Diagram', field: 'edges', value: [['不存在', '终点']], invalid: 'edges[0][0]' },
    { type: 'Diagram', field: 'edges', value: [['起点', '不存在']], invalid: 'edges[0][1]' },
    { type: 'Diagram', field: 'edges', value: [['起点', '起点']], invalid: 'edges[0][1]' },
    { type: 'Diagram', field: 'edges', value: [['终点', '起点']], invalid: 'edges[0][1]' },
    { type: 'GeoMap', field: 'latitudes', value: [0] },
    { type: 'GeoMap', field: 'latitudes', value: [91, 0], invalid: 'latitudes[0]' },
    { type: 'GeoMap', field: 'longitudes', value: [0, -181], invalid: 'longitudes[1]' },
    { type: 'GeoMap', field: 'longitudes', value: [0, NaN], invalid: 'longitudes[1]' },
    { type: 'Table', field: 'columnAligns', value: ['start', 'end'] },
    { type: 'Table', field: 'columnAligns', value: ['right'], invalid: 'columnAligns[0]' },
    { type: 'Table', field: 'emphasisColumn', value: 0.5 },
    { type: 'Table', field: 'emphasisColumn', value: 1 },
    { type: 'Show', field: 'when', value: 'false' },
    { type: 'Carousel', field: 'columns', value: 5 },
    { type: 'Formula', field: 'expression', value: 2 },
    { type: 'CopyButton', field: 'onClick', value: 'event_1' },
  ] as const)('$type 定位非法 $field（$#）', (example) => {
    const { type, field, value } = example;
    const extra = 'extra' in example ? example.extra : {};
    const invalidField = 'invalid' in example ? example.invalid : field;
    expect(validateTree(node(type, { ...cases[type].base, ...extra, [field]: value }))).toEqual({
      ok: false,
      error: { path: '$.props.' + invalidField, nodeId: type, message: expect.any(String) },
    });
  });

  test.each(['0001-01-01', '2000-02-29', '9999-12-31'])('接受 %s 并将范围端点视为可选日期', (value) => {
    expect(validateTree(node('DatePicker', { ...control, value, min: value, max: value })).ok).toBe(true);
  });

  test('连线可跨层，也可省略全部连线', () => {
    const props = { label: '流程', levels: [['甲'], ['乙'], ['丙']] };
    expect(validateTree(node('Diagram', { ...props, edges: [['甲', '丙']] })).ok).toBe(true);
    expect(validateTree(node('Diagram', { ...props, edges: [] })).ok).toBe(true);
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
