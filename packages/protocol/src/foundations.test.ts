import { describe, expect, it, vi } from 'vitest';
import { choiceOptions, isChoiceOptions, sliderStepAlignment, validateTree } from './index';

const control = { label: '设置', onChange: 'change' };
const options = [{ label: '30 分钟', value: '30' }, { label: '60 分钟', value: '60' }];
const panel = (id: string) => ({ id, type: 'Box', props: {}, children: [] });
const node = (type: string, props: Record<string, unknown>) => ({ id: type, type, props });

describe('选择标签和值', () => {
  it.each(['Select', 'RadioGroup', 'SegmentedControl', 'Combobox'])('%s 接受同质选项并保留原始形状', type => {
    const input = node(type, { ...control, value: '30', options });
    expect(validateTree(input)).toEqual({ ok: true, tree: { ...input, props: { ...input.props, disabled: false } } });
    expect(validateTree(node(type, { ...input.props, value: '30 分钟' }))).toMatchObject({ ok: false, error: { path: '$.props.value' } });
    expect(choiceOptions(['30', '60'] as const)).toEqual([{ label: '30', value: '30' }, { label: '60', value: '60' }]);
  });

  it('拒绝混排、额外键、重复或缺失值以及读取器', () => {
    const get = vi.fn(() => '不可读');
    const inaccessible = Object.defineProperty({ label: '30 分钟' }, 'value', { enumerable: true, get });
    for (const invalid of [[], ['30', options[0]], [options[0], '60'], [{ ...options[0], id: '30' }],
      [options[0], { ...options[1], value: '30' }], [{ label: '缺失' }], [{ label: ' ', value: '30' }],
      [{ label: '空白', value: ' ' }], Array(1), [inaccessible], Object.assign(['30'], { extra: true })]) {
      expect(isChoiceOptions(invalid)).toBe(false);
      expect(validateTree(node('Combobox', { ...control, options: invalid, value: '30' }))).toMatchObject({ ok: false });
    }
    expect(get).not.toHaveBeenCalled();
    expect(isChoiceOptions(options)).toBe(true);
    expect(isChoiceOptions([{ label: '相同', value: 'a' }, { label: '相同', value: 'b' }])).toBe(true);
  });

  it('多选可清空，保留有效值和输入顺序', () => {
    for (const value of [[], ['60', '30']]) {
      const input = node('MultiSelect', { ...control, value, options });
      expect(validateTree(input)).toEqual({ ok: true, tree: { ...input, props: { ...input.props, disabled: false } } });
    }
    for (const value of [['30', '30'], ['30 分钟'], '30', [60], Array(1)]) {
      expect(validateTree(node('MultiSelect', { ...control, value, options }))).toMatchObject({ ok: false });
    }
  });

  it('Tabs 仍需受控，每个字符串值对应恰好一个直接面板', () => {
    const input = { ...node('Tabs', { ...control, value: '60', options }), children: [panel('a'), panel('b')] };
    expect(validateTree(input)).toEqual({ ok: true, tree: { ...input, props: { ...input.props, disabled: false, variant: 'line' } } });
    expect(validateTree({ ...input, children: [panel('a')] })).toMatchObject({ ok: false, error: { path: '$.children' } });
    expect(validateTree({ ...input, props: { label: '设置', value: '60', options } })).toMatchObject({ ok: false, error: { path: '$.props.onChange' } });
  });
});

describe('数值控件和散点数据', () => {
  it('数值输入只在显式步长下要求与上下界对齐', () => {
    expect(validateTree(node('NumberInput', { ...control, min: 0, max: 3, value: 1.1 })).ok).toBe(true);
    expect(validateTree(node('NumberInput', { ...control, min: 0, max: 3, value: 1.5, step: 0.5 })).ok).toBe(true);
    expect(validateTree(node('NumberInput', { ...control, min: 0, max: 3, value: 1.1, step: 0.5 })))
      .toMatchObject({ ok: false, error: { path: '$.props.value' } });
    expect(sliderStepAlignment(0, Infinity, 1, 0.5)).toEqual({ max: false, value: false });
  });

  it('区间端点有限、恰好两个、有序、在范围内且与显式步长对齐', () => {
    const prefix = { ...control, min: -2, max: 4, step: 0.5 };
    for (const [value, field] of [
      [[1], 'value'], [[1, 2, 3], 'value'], [[1, 0], 'value'], [[-2.5, 0], 'value[0]'],
      [[0, 4.5], 'value[1]'], [[0, Infinity], 'value[1]'], [[0, 1.2], 'value[1]'],
      [[0, '2'], 'value[1]'], [1, 'value'], [Array(2), 'value[0]'],
    ] as const) {
      expect(validateTree(node('RangeSlider', { ...prefix, value })))
        .toMatchObject({ ok: false, error: { path: '$.props.' + field } });
    }
    for (const value of [[-2, 4], [0.5, 0.5]]) {
      expect(validateTree(node('RangeSlider', { ...prefix, value })).ok).toBe(true);
    }
  });

  it('Value 可以引用单个数值输入，区间不能作为单个数值读取', () => {
    const root = panel('root');
    const source = node('NumberInput', { ...control, value: 5 });
    const range = node('RangeSlider', { ...control, value: [3, 5] });
    expect(validateTree({ ...root, children: [source, node('Value', { source: source.id })] }).ok).toBe(true);
    expect(validateTree({ ...root, children: [range, node('Value', { source: range.id })] }))
      .toMatchObject({ ok: false, error: { path: '$.children[1].props.source' } });
  });

  it('ScatterChart 接受负坐标，仍拒绝不等长和非有限坐标', () => {
    const props = { label: '坐标', labels: ['A', 'B'], xValues: [-2, 3], yValues: [-5, 0] };
    expect(validateTree(node('ScatterChart', props)).ok).toBe(true);
    expect(validateTree(node('ScatterChart', { ...props, yValues: [0] })))
      .toMatchObject({ ok: false, error: { path: '$.props.yValues' } });
    expect(validateTree(node('ScatterChart', { ...props, xValues: [-Infinity, 3] })))
      .toMatchObject({ ok: false, error: { path: '$.props.xValues[0]' } });
    expect(validateTree(node('AreaChart', { label: '面积', labels: ['A'], values: [-1] })).ok).toBe(false);
  });
});

it('新增预置颜色和图标，仍拒绝未登记图标和图片地址', () => {
  for (const color of ['accent', 'success', 'warning']) {
    expect(validateTree(node('Text', { content: '可读', color })).ok).toBe(true);
    expect(validateTree(node('Icon', { name: 'check-circle', label: '状态', color })).ok).toBe(true);
  }
  expect(validateTree(node('Icon', { name: 'https://example.org/icon.svg', label: '未批准' })).ok).toBe(false);
  expect(validateTree(node('Image', { asset: 'alpine', alt: '图片', src: 'https://example.org/image.svg' })).ok).toBe(false);
});
