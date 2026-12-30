// @vitest-environment node

import { describe, expect, expectTypeOf, test, vi } from 'vitest';
import markdown from '../../../fixtures/markdown.json';
import recipe from '../../../fixtures/recipe.json';
import temperature from '../../../fixtures/temperature.json';
import trip from '../../../fixtures/trip.json';
import { componentTypes, validateTree, type UIEvent, type UINode } from './index';

function slider(props: Record<string, unknown> = {}) {
  return { id: 'slider', type: 'Slider', props: { label: '数值', value: 20, onChange: 'event_1', ...props } };
}

function box(id: string, children: unknown[]) {
  return { id, type: 'Box', props: {}, children };
}

describe('UI 树契约', () => {
  test('组件清单与静态节点类型一致，事件使用各自的载荷', () => {
    expect(componentTypes).toEqual([
      'Box', 'Text', 'Markdown', 'Slider', 'Button',
      'Row', 'Grid', 'Heading', 'Divider', 'Progress', 'Input', 'Checkbox', 'Select', 'Value',
      'Card', 'List', 'Disclosure', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Table', 'BarChart', 'LineChart',
      'Switch', 'Textarea', 'RadioGroup', 'SegmentedControl', 'Stepper',
      'DatePicker', 'CopyButton', 'Link', 'Show', 'Carousel', 'Formula', 'DonutChart', 'Diagram', 'GeoMap',
      'Stack', 'Spacer', 'ScrollArea', 'AspectRatio', 'NumberInput', 'RangeSlider', 'Combobox', 'MultiSelect', 'Tabs',
      'Tooltip', 'Popover', 'Dialog', 'Spinner', 'Skeleton', 'Alert', 'AreaChart', 'ScatterChart',
    ]);
    expectTypeOf<UINode['type']>().toEqualTypeOf<(typeof componentTypes)[number]>();
    expectTypeOf<Extract<UIEvent, { type: 'change' }>['value']>().toEqualTypeOf<number>();
    expectTypeOf<Extract<UIEvent, { type: 'input' }>['value']>().toEqualTypeOf<string>();
    expectTypeOf<Extract<UIEvent, { type: 'check' }>['value']>().toEqualTypeOf<boolean>();
    expectTypeOf<Extract<UIEvent, { type: 'select' }>['value']>().toEqualTypeOf<string>();
    expectTypeOf<Extract<UIEvent, { type: 'range' }>['value']>().toEqualTypeOf<number[]>();
    expectTypeOf<Extract<UIEvent, { type: 'multiSelect' }>['value']>().toEqualTypeOf<string[]>();
    expectTypeOf<keyof Extract<UIEvent, { type: 'click' }>>().toEqualTypeOf<'type' | 'nodeId' | 'eventId'>();
  });

  test.each([
    { name: '温度', input: temperature },
    { name: '食谱', input: recipe },
    { name: '纯 Markdown', input: markdown },
    { name: '出行', input: trip },
  ])('$name 样本可以通过同一入口校验和 JSON 往返', ({ input }) => {
    const result = validateTree(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(validateTree(JSON.parse(JSON.stringify(result.tree)))).toEqual(result);
    }
  });

  test('支持空 Box、空内容和保留显式语义样式', () => {
    const input = {
      id: 'root', type: 'Box', props: { padding: 'md', gap: 'sm' }, children: [
        box('empty', []),
        { id: 'text', type: 'Text', props: { content: '', color: 'secondary' } },
        { id: 'markdown', type: 'Markdown', props: { content: '' } },
      ],
    };
    expect(validateTree(input)).toEqual({ ok: true, tree: input });
  });

  test('只在省略时为按钮补充默认值', () => {
    const button = { id: 'button', type: 'Button', props: { label: '记录', onClick: 'Record-1' } };
    const disabled = { ...button, id: 'disabled', props: { ...button.props, disabled: true } };
    expect(validateTree(box('root', [button, disabled]))).toEqual({
      ok: true,
      tree: box('root', [{ ...button, props: { ...button.props, disabled: false } }, disabled]),
    });
    expect(button.props).not.toHaveProperty('disabled');
  });
});

describe('滑块范围', () => {
  test.each([
    { name: '省略范围', props: { value: 20 }, min: 0, max: 100, disabled: false },
    { name: '显式范围', props: { value: 3, min: 1, max: 12 }, min: 1, max: 12, disabled: false },
    { name: '只指定下限并保留当前值 0', props: { value: 0, min: -20 }, min: -20, max: 100, disabled: false },
    { name: '只指定上限', props: { value: 5, max: 5 }, min: 0, max: 5, disabled: false },
    { name: '保留上限 0 和禁用状态', props: { value: 0, min: -20, max: 0, disabled: true }, min: -20, max: 0, disabled: true },
    { name: '接受处于下限的值', props: { value: 0 }, min: 0, max: 100, disabled: false },
  ])('$name', ({ props, min, max, disabled }) => {
    const input = slider(props);
    const originalProps = { ...input.props };
    Object.freeze(input.props);
    expect(validateTree(input)).toEqual({ ok: true, tree: { ...input, props: { ...input.props, min, max, disabled } } });
    expect(input.props).toEqual(originalProps);
  });

  test.each([
    { props: { value: NaN }, field: 'value', cause: '有限数值' },
    { props: { min: -Infinity }, field: 'min', cause: '有限数值' },
    { props: { max: Infinity }, field: 'max', cause: '有限数值' },
    { props: { value: '20' }, field: 'value', cause: '有限数值' },
    { props: { min: undefined }, field: 'min', cause: '有限数值' },
    { props: { max: null }, field: 'max', cause: '有限数值' },
    { props: { min: 12, max: 1 }, field: 'max', cause: '最小值必须小于最大值' },
    { props: { min: 12, max: 12 }, field: 'max', cause: '最小值必须小于最大值' },
    { props: { min: 120 }, field: 'min', cause: '最小值必须小于最大值' },
    { props: { value: -1 }, field: 'value', cause: '0 到 100 之间' },
    { props: { value: 13, min: 1, max: 12 }, field: 'value', cause: '1 到 12 之间' },
  ])('拒绝 $field 的非法值 $props', ({ props, field, cause }) => {
    expect(validateTree(slider(props))).toEqual({
      ok: false,
      error: { path: `$.props.${field}`, nodeId: 'slider', message: expect.stringContaining(cause) },
    });
  });
});

describe('整树诊断', () => {
  test.each([
    { name: '空树', input: null, path: '$', cause: '普通对象' },
    { name: '空节点 ID', input: { ...slider(), id: ' ' }, path: '$.id', cause: '非空字符串' },
    { name: '未知组件', input: { ...slider(), type: 'Unknown' }, path: '$.type', cause: '未知' },
    { name: '缺失 props', input: { type: 'Text', id: 'text' }, path: '$.props', cause: '普通对象' },
    { name: '缺失内容', input: { type: 'Text', id: 'text', props: {} }, path: '$.props.content', cause: '字符串' },
    { name: '缺失子节点数组', input: { type: 'Box', id: 'box', props: {} }, path: '$.children', cause: '数组' },
    { name: '叶节点的子节点', input: { ...slider(), children: [] }, path: '$.children', cause: '只有 Box' },
    { name: '未知节点字段', input: { ...slider(), title: '自定义' }, path: '$.title', cause: '未声明' },
    { name: '任意 CSS', input: slider({ style: { color: 'red' } }), path: '$.props.style', cause: '未声明' },
    { name: '未知控件属性', input: slider({ stepSize: 1 }), path: '$.props.stepSize', cause: '未声明' },
    { name: '非法间距', input: { ...box('box', []), props: { padding: 'xxl' } }, path: '$.props.padding', cause: 'sm 或 md' },
    { name: '非法颜色', input: { type: 'Text', id: 'text', props: { content: '文字', color: 'red' } }, path: '$.props.color', cause: 'primary 或 secondary' },
    { name: '空控件标签', input: slider({ label: '  ' }), path: '$.props.label', cause: '非空字符串' },
    { name: '空禁用值', input: slider({ disabled: undefined }), path: '$.props.disabled', cause: '布尔值' },
    { name: '宿主回调', input: slider({ onChange: () => 21 }), path: '$.props.onChange', cause: '事件 ID' },
    { name: '代码表达式', input: slider({ onChange: 'emit(value)' }), path: '$.props.onChange', cause: '事件 ID' },
    { name: '非字母开头的事件 ID', input: slider({ onChange: '1event' }), path: '$.props.onChange', cause: '事件 ID' },
    { name: '多行事件 ID', input: slider({ onChange: 'event_1\n' }), path: '$.props.onChange', cause: '事件 ID' },
    { name: '缺失事件 ID', input: { type: 'Button', id: 'button', props: { label: '记录' } }, path: '$.props.onClick', cause: '事件 ID' },
  ])('拒绝$name', ({ input, path, cause }) => {
    expect(validateTree(input)).toMatchObject({ ok: false, error: { path, message: expect.stringContaining(cause) } });
  });

  test('拒绝不同容器中的重复节点 ID 并报告第二次出现的位置', () => {
    expect(validateTree(box('root', [box('first', [slider()]), box('second', [slider()])]))).toEqual({
      ok: false,
      error: {
        path: '$.children[1].children[0].id',
        nodeId: 'slider',
        message: expect.stringContaining('重复的节点 ID'),
      },
    });
  });

  test('拒绝循环引用', () => {
    const cyclic = box('root', []);
    cyclic.children.push(cyclic);
    expect(validateTree(cyclic)).toMatchObject({ ok: false, error: { path: '$.children[0].id', nodeId: 'root' } });
  });

  test('拒绝继承属性和原型字段', () => {
    const inherited = { ...slider(), props: Object.create(slider().props) };
    const ownPrototype = { ...slider(), props: JSON.parse('{"__proto__": {"style": "background:red"}}') };
    expect(validateTree(inherited)).toMatchObject({ ok: false, error: { path: '$.props', nodeId: 'slider' } });
    expect(validateTree(ownPrototype)).toMatchObject({ ok: false, error: { path: '$.props.__proto__', nodeId: 'slider' } });
  });

  test('拒绝访问器、非枚举和符号字段', () => {
    const read = vi.fn(() => slider().props);
    const accessor = Object.defineProperty(slider(), 'props', { get: read });
    const hidden = Object.defineProperty(slider().props, 'min', { value: 0 });
    const symbol = { ...slider().props, [Symbol('extra')]: 1 };
    expect(validateTree(accessor)).toMatchObject({ ok: false, error: { path: '$.props', nodeId: 'slider' } });
    expect(read).not.toHaveBeenCalled();
    expect(validateTree({ ...slider(), props: hidden })).toMatchObject({ ok: false, error: { path: '$.props.min' } });
    expect(validateTree({ ...slider(), props: symbol })).toMatchObject({ ok: false, error: { path: '$.props[Symbol(extra)]' } });
  });

  test('拒绝稀疏数组、附加字段和无法读取的子节点数组', () => {
    const sparse: unknown[] = [];
    sparse[1] = slider();
    const extra = Object.assign([slider()], { name: '附加字段' });
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(validateTree(box('root', sparse))).toMatchObject({ ok: false, error: { path: '$.children[0]' } });
    expect(validateTree(box('root', extra))).toMatchObject({ ok: false, error: { path: '$.children.name' } });
    expect(validateTree(box('root', revoked.proxy))).toMatchObject({ ok: false, error: { path: '$.children' } });
  });

  test('校验 256 层树并定位第 257 层', () => {
    let tree: unknown = slider();
    for (let level = 2; level <= 256; level++) {
      tree = box(`box-${level}`, [tree]);
    }
    expect(validateTree(tree).ok).toBe(true);
    expect(validateTree(box('too-deep', [tree]))).toEqual({
      ok: false,
      error: { path: `$${'.children[0]'.repeat(256)}`, message: '节点层级不能超过 256 层' },
    });
  });
});
