// @vitest-environment node

import { describe, expect, test } from 'vitest';
import { validateTree } from './index';

function leaf(type: string, props: Record<string, unknown>, id = type) {
  return { id, type, props };
}

const control = { label: '选择', onChange: 'event_1' };

function value(props: Record<string, unknown>, id = 'reading') {
  return leaf('Value', props, id);
}

function box(children: unknown[]) {
  return { id: 'root', type: 'Box', props: {}, children };
}

function slider(props: Record<string, unknown> = {}) {
  return leaf('Slider', { ...control, value: 20, ...props }, 'slider');
}

describe('扩展节点契约', () => {
  test('旧输入仍使用原有默认值', () => {
    const button = leaf('Button', { label: '记录', onClick: 'event_record' });
    const input = box([leaf('Markdown', { content: '## 样本' }), slider(), button]);
    expect(validateTree(input)).toEqual({
      ok: true,
      tree: box([
        input.children[0],
        slider({ min: 0, max: 100, disabled: false }),
        { ...button, props: { ...button.props, disabled: false } },
      ]),
    });
  });

  test('Row 与 Grid 保留子项次序及语义间距', () => {
    const row = {
      id: 'row', type: 'Row', props: { gap: 'sm' }, children: [
        leaf('Heading', { content: '本周进度' }),
        leaf('Divider', {}),
      ],
    };
    const grid = { id: 'grid', type: 'Grid', props: { padding: 'md' }, children: [row] };
    expect(validateTree(grid)).toEqual({ ok: true, tree: grid });
  });

  test.each([0, 25.5, 100])('进度条接受 %s', (percent) => {
    const input = leaf('Progress', { label: '进度', value: percent });
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test.each([
    { type: 'Input', props: { value: '', placeholder: '请输入文字' } },
    { type: 'Input', props: { value: '中文', disabled: true } },
    { type: 'Checkbox', props: { checked: false } },
    { type: 'Checkbox', props: { checked: true, disabled: true } },
    { type: 'Select', props: { value: '浅色', options: ['深色', '浅色'] } },
  ])('$type 保留合法值，只为缺省项补值', ({ type, props }) => {
    const input = leaf(type, { ...control, ...props });
    expect(validateTree(input)).toEqual({
      ok: true, tree: { ...input, props: { disabled: false, ...input.props } },
    });
  });

  test.each([
    { input: leaf('Grid', {}), path: '$.children', message: '数组' },
    { input: { ...leaf('Row', { gap: 'xxl' }), children: [] }, path: '$.props.gap', message: 'sm 或 md' },
    { input: leaf('Heading', { content: 1 }), path: '$.props.content', message: '字符串' },
    { input: { ...leaf('Heading', { content: '标题' }), children: [] }, path: '$.children', message: '可以包含子节点' },
    { input: leaf('Divider', { color: 'primary' }), path: '$.props.color', message: '未声明' },
    { input: leaf('Progress', { label: '进度', value: -1 }), path: '$.props.value', message: '0 到 100' },
    { input: leaf('Progress', { label: '进度', value: 101 }), path: '$.props.value', message: '0 到 100' },
    { input: leaf('Progress', { label: '进度', value: Infinity }), path: '$.props.value', message: '有限数值' },
    { input: leaf('Input', { ...control, value: 7 }), path: '$.props.value', message: '字符串' },
    { input: leaf('Input', { ...control, value: '', placeholder: undefined }), path: '$.props.placeholder', message: '字符串' },
    { input: leaf('Input', { ...control, value: '', onChange: () => '字' }), path: '$.props.onChange', message: '事件 ID' },
    { input: leaf('Checkbox', { ...control, checked: 'false' }), path: '$.props.checked', message: '布尔值' },
    { input: leaf('Checkbox', { ...control, checked: false, disabled: 'false' }), path: '$.props.disabled', message: '布尔值' },
    { input: leaf('Select', { ...control, value: 'a', options: ['b'] }), path: '$.props.value', message: '与一个选项匹配' },
    { input: leaf('Select', { ...control, value: 'a', options: [] }), path: '$.props.options', message: '至少要有一项' },
    { input: leaf('Select', { ...control, value: 'a', options: ['a', 1] }), path: '$.props.options[1]', message: '非空字符串' },
    { input: leaf('Select', { ...control, value: 'a', options: ['a', ''] }), path: '$.props.options[1]', message: '非空字符串' },
    { input: leaf('Select', { ...control, value: 'a', options: ['a', '  '] }), path: '$.props.options[1]', message: '非空字符串' },
    { input: leaf('Select', { ...control, value: 'a', options: ['a', 'b', 'a'] }), path: '$.props.options[2]', message: '不能重复' },
  ])('拒绝 $input.type 的 $path 非法值', ({ input, path, message }) => {
    expect(validateTree(input)).toEqual({
      ok: false,
      error: { path, nodeId: input.id, message: expect.stringContaining(message) },
    });
  });
});

describe('Value 的数值来源', () => {
  test('接受直接数值，补齐缺省值并保留显式 0', () => {
    expect(validateTree(value({ value: 0 }))).toEqual({
      ok: true, tree: value({ value: 0, scale: 1, offset: 0 }),
    });
    const input = value({ value: 42, scale: 0, offset: 0, precision: 0, unit: '°C' });
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test('支持跨容器的前向引用与多个读数', () => {
    const row = {
      id: 'row', type: 'Row', props: {}, children: [
        value({ source: 'slider', scale: -1.8, offset: 32, precision: 6 }),
        value({ source: 'slider' }, 'second-reading'),
      ],
    };
    const input = box([row, slider()]);
    expect(validateTree(input)).toEqual({
      ok: true,
      tree: box([
        { ...row, children: [row.children[0], value({ source: 'slider', scale: 1, offset: 0 }, 'second-reading')] },
        slider({ min: 0, max: 100, disabled: false }),
      ]),
    });
  });

  test.each([
    { props: {}, field: 'value', message: '必须提供' },
    { props: { value: 1, source: 'slider' }, field: 'source', message: '其中之一' },
    { props: { source: '' }, field: 'source', message: '非空字符串' },
    { props: { value: NaN }, field: 'value', message: '有限数值' },
    { props: { value: 20, scale: '1.8' }, field: 'scale', message: '有限数值' },
    { props: { value: 20, offset: Infinity }, field: 'offset', message: '有限数值' },
    { props: { value: 20, precision: 7 }, field: 'precision', message: '0 到 6' },
    { props: { value: 20, precision: -1 }, field: 'precision', message: '0 到 6' },
    { props: { value: 20, precision: 1.5 }, field: 'precision', message: '整数' },
    { props: { value: 20, precision: undefined }, field: 'precision', message: '有限数值' },
    { props: { value: 20, unit: 1 }, field: 'unit', message: '字符串' },
    { props: { value: 2, scale: Number.MAX_VALUE }, field: 'value', message: '换算结果' },
    { props: { value: Number.MAX_VALUE, offset: Number.MAX_VALUE }, field: 'value', message: '换算结果' },
  ])('拒绝非法 $field', ({ props, field, message }) => {
    expect(validateTree(value(props))).toEqual({
      ok: false,
      error: { path: `$.props.${field}`, nodeId: 'reading', message: expect.stringContaining(message) },
    });
  });

  test.each([
    { source: 'missing', siblings: [], message: '节点不存在' },
    { source: 'root', siblings: [], message: 'Slider、Stepper 或 NumberInput 节点' },
    { source: 'reading', siblings: [], message: 'Slider、Stepper 或 NumberInput 节点' },
    { source: 'other-reading', siblings: [value({ source: 'reading' }, 'other-reading')], message: 'Slider、Stepper 或 NumberInput 节点' },
    { source: 'slider', siblings: [slider({ value: 0, max: 2 })], message: '换算结果' },
    { source: 'slider', siblings: [slider({ value: 0, min: -2, max: 1 })], message: '换算结果' },
  ])('拒绝非法引用 $source：$message', ({ source, siblings, message }) => {
    const input = box([value({ source, scale: Number.MAX_VALUE }), ...siblings]);
    expect(validateTree(input)).toEqual({
      ok: false,
      error: { path: '$.children[0].props.source', nodeId: 'reading', message: expect.stringContaining(message) },
    });
  });
});
