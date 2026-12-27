// @vitest-environment node

import { describe, expect, test, vi } from 'vitest';
import { collectionOutputKinds, validateProgram } from './index';

function node(id: string, type: string, props: Record<string, unknown>) {
  return { id, type, props };
}

function box(id: string, children: unknown[]) {
  return { ...node(id, 'Box', {}), children };
}

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, answerId: 'answer-a', version: 1, states: {}, source: 'return {};', outputs: [],
    root: node('message', 'Text', { content: '准备计算' }), targets: [], bindings: [], ...overrides,
  };
}

const slider = node('temp', 'Slider', { label: '摄氏温度', value: 20, onChange: 'change_temp' });
const sliderTarget = { nodeId: 'temp', prop: 'value', state: 'temperature' };
const sliderBinding = { nodeId: 'temp', eventId: 'change_temp', state: 'temperature' };

function temperature(overrides: Record<string, unknown> = {}) {
  return snapshot({
    states: { temperature: 20 }, root: slider, targets: [sliderTarget], bindings: [sliderBinding], ...overrides,
  });
}

describe('程序声明和节点目标', () => {
  test('接受无控件快照、未展示的输出和普通源码字符串', () => {
    const input = snapshot({ source: 'throw new Error("测试执行器");', outputs: ['预留的输出'] });
    expect(validateProgram(input)).toStrictEqual({ ok: true, program: input });
  });

  test('规范化根树并保留程序标识、状态、输出和绑定', () => {
    const root = box('root', [slider, node('reading', 'Value', { value: 68, unit: '°F' })]);
    const input = temperature({
      version: 4, root, source: 'return { fahrenheit: state.temperature * 1.8 + 32 };', outputs: ['fahrenheit'],
      targets: [sliderTarget, { nodeId: 'reading', prop: 'value', output: 'fahrenheit' }],
    });
    const result = validateProgram(input);
    expect(result).toStrictEqual({
      ok: true,
      program: {
        ...input, root: box('root', [
          { ...slider, props: { ...slider.props, min: 0, max: 100, disabled: false } },
          node('reading', 'Value', { value: 68, unit: '°F', scale: 1, offset: 0 }),
        ]),
      },
    });
    expect(slider.props).not.toHaveProperty('min');
    if (result.ok) {
      expect(validateProgram(JSON.parse(JSON.stringify(result.program)))).toStrictEqual(result);
    }
  });

  test('接受合法的内容、禁用和语义目标，最终属性值留给求值阶段验证', () => {
    const root = box('root', [
      node('message', 'Text', { content: '摘要' }),
      node('reset', 'Button', { label: '重置', onClick: 'reset_temp' }),
      slider,
    ]);
    const input = temperature({
      states: { temperature: 125, disabled: false, color: 'secondary' }, root, outputs: ['summary'],
      targets: [
        sliderTarget, { nodeId: 'message', prop: 'content', output: 'summary' },
        { nodeId: 'message', prop: 'color', state: 'color' }, { nodeId: 'reset', prop: 'disabled', state: 'disabled' },
      ],
      bindings: [sliderBinding, { nodeId: 'reset', eventId: 'reset_temp', state: 'temperature', value: 20 }],
    });
    expect(validateProgram(input).ok).toBe(true);
  });

  test('日期控件绑定字符串，条件容器和复制内容复用标量目标', () => {
    const date = node('date', 'DatePicker', { label: '日期', value: '2025-02-28', onChange: 'pick' });
    const copy = node('copy', 'CopyButton', { text: '初始日期' });
    const show = { ...node('show', 'Show', { when: false }), children: [copy] };
    const input = snapshot({
      states: { date: '2025-02-28', visible: true }, root: box('root', [date, show]),
      source: 'return { summary: state.date };', outputs: ['summary'],
      targets: [
        { nodeId: 'date', prop: 'value', state: 'date' },
        { nodeId: 'show', prop: 'when', state: 'visible' },
        { nodeId: 'copy', prop: 'text', output: 'summary' },
      ],
      bindings: [{ nodeId: 'date', eventId: 'pick', state: 'date' }],
    });
    expect(validateProgram(input).ok).toBe(true);
    expect(validateProgram({ ...input, states: { date: 20250228, visible: true } })).toMatchObject({
      ok: false, error: { path: '$.targets[0].state', nodeId: 'date' },
    });
  });

  test('链接地址和日期边界必须为静态字段', () => {
    const root = box('root', [
      node('link', 'Link', { label: '网站', href: 'https://example.com' }),
      node('date', 'DatePicker', { label: '日期', value: '2025-02-28', onChange: 'pick' }),
    ]);
    const input = snapshot({ root, outputs: ['value'] });
    for (const [nodeId, prop] of [['link', 'href'], ['date', 'min'], ['date', 'max']]) {
      expect(validateProgram({ ...input, targets: [{ nodeId, prop, output: 'value' }] })).toMatchObject({
        ok: false, error: { path: '$.targets[0].prop', nodeId },
      });
    }
  });

  test('预置图标可读取状态和派生字符串，事件与资源目标仍受限', () => {
    const root = box('root', [
      node('task', 'Button', { label: '标记完成', icon: 'check', onClick: 'finish' }),
      node('copy', 'CopyButton', { text: '计划', icon: 'copy' }),
      node('status', 'Icon', { name: 'clock', label: '任务状态' }),
    ]);
    const targets = [
      { nodeId: 'task', prop: 'icon', state: 'selected' },
      { nodeId: 'copy', prop: 'icon', output: 'copyIcon' },
      { nodeId: 'status', prop: 'name', state: 'selected' },
    ];
    const input = snapshot({ root, targets, states: { selected: 'reset' },
      source: 'return { copyIcon: "code" };', outputs: ['copyIcon'],
      bindings: [{ nodeId: 'task', eventId: 'finish', state: 'selected', value: 'check' }],
    });
    expect(validateProgram(input).ok).toBe(true);
    expect(validateProgram({ ...input, states: { selected: true } })).toMatchObject({
      ok: false, error: { path: '$.targets[0].state', nodeId: 'task' },
    });
    expect(validateProgram({ ...input, targets: [{ nodeId: 'task', prop: 'onClick', output: 'copyIcon' }] })).toMatchObject({
      ok: false, error: { path: '$.targets[0].prop', nodeId: 'task' },
    });
  });

  test.each([
    { input: snapshot({ schemaVersion: 2 }), path: '$.schemaVersion', message: '格式版本 1' },
    { input: snapshot({ answerId: '  ' }), path: '$.answerId', message: '非空字符串' },
    { input: snapshot({ version: 0 }), path: '$.version', message: '正安全整数' },
    { input: snapshot({ version: 1.5 }), path: '$.version', message: '正安全整数' },
    { input: snapshot({ version: Number.MAX_SAFE_INTEGER + 1 }), path: '$.version', message: '正安全整数' },
    { input: snapshot({ source: 12 }), path: '$.source', message: '必须是字符串' },
    { input: snapshot({ extra: true }), path: '$.extra', message: '未声明的字段' },
    { input: snapshot({ states: [] }), path: '$.states', message: '普通对象' },
    { input: snapshot({ states: { n: Infinity } }), path: '$.states.n', message: '有限数值' },
    { input: snapshot({ states: { n: null } }), path: '$.states.n', message: '有限数值' },
    { input: snapshot({ states: { n: { initial: null } } }), path: '$.states.n.initial', message: '有限数值' },
    { input: snapshot({ states: JSON.parse('{"__proto__": 1}') }), path: '$.states.__proto__', message: '保留' },
    { input: snapshot({ outputs: ['listed', 'listed'] }), path: '$.outputs[1]', message: '不能重复' },
    { input: snapshot({ outputs: ['constructor'] }), path: '$.outputs[0]', message: '保留' },
    { input: snapshot({ outputs: [''] }), path: '$.outputs[0]', message: '非空字符串' },
    { input: snapshot({ root: node('photo', 'Image', { asset: 'remote', alt: '' }) }), path: '$.root.props.asset', message: 'alpine 或 coast' },
    { input: temperature({ targets: [{ nodeId: 'temp', prop: 'value' }] }), path: '$.targets[0].state', message: '必须声明' },
    { input: temperature({ targets: [{ ...sliderTarget, state: 'missing' }] }), path: '$.targets[0].state', message: '状态未声明' },
    { input: temperature({ targets: [{ ...sliderTarget, nodeId: 'missing' }] }), path: '$.targets[0].nodeId', message: '节点不存在' },
    { input: temperature({ targets: [{ ...sliderTarget, output: 'published' }] }), path: '$.targets[0].output', message: '其中之一' },
    { input: temperature({ targets: [{ nodeId: 'temp', prop: 'tone', output: 'missing' }] }), path: '$.targets[0].output', message: '输出未声明' },
    { input: temperature({ targets: [sliderTarget, sliderTarget] }), path: '$.targets[1].prop', message: '多个目标' },
    { input: temperature({ targets: [{ ...sliderTarget, prop: 'onChange' }] }), path: '$.targets[0].prop', message: '不支持' },
    { input: temperature({ targets: [{ ...sliderTarget, prop: 'step' }] }), path: '$.targets[0].prop', message: '不支持' },
    { input: temperature({ targets: [{ ...sliderTarget, prop: '__proto__' }] }), path: '$.targets[0].prop', message: '不支持' },
    { input: temperature({ states: { temperature: '20' } }), path: '$.targets[0].state', message: '类型与节点属性不兼容' },
    {
      input: temperature({ root: box('root', [slider, node('value', 'Value', { source: 'temp' })]),
        targets: [sliderTarget, { ...sliderTarget, nodeId: 'value' }] }),
      path: '$.targets[1].prop', message: '不支持',
    },
  ])('在 $path 诊断非法程序', ({ input, path, message }) => {
    expect(validateProgram(input)).toMatchObject({ ok: false, error: { path, message: expect.stringContaining(message) } });
  });
});

describe('集合派生输出', () => {
  const labels = ['A', 'B'];
  const values = [0, 1];
  const chart = node('chart', 'BarChart', { label: '样本', labels, values });
  const table = node('table', 'Table', { caption: '样本', columns: labels, rows: [['0', '1']] });
  const line = node('line', 'LineChart', { label: '样本', labels, values, compareName: '对照', compareValues: values });
  const text = node('text', 'Text', { content: '' });
  const series = { nodeId: 'chart', prop: 'values', output: 'series' };
  const input = snapshot({
    root: box('root', [chart, table, line, text]), outputs: ['series', 'toString', 'rows', 'summary', 'hasOwnProperty'],
    targets: [
      series, { ...series, nodeId: 'line', prop: 'compareValues' },
      { nodeId: 'table', prop: 'columns', output: 'toString' },
      { nodeId: 'table', prop: 'rows', output: 'rows' },
      { nodeId: 'text', prop: 'content', output: 'summary' },
    ],
  });

  test('由有效目标推导三类集合，允许同型输出复用并保留快照格式', () => {
    const result = validateProgram(input);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    const kinds = collectionOutputKinds(result.program);
    expect({ ...kinds }).toStrictEqual({ series: 'number[]', toString: 'string[]', rows: 'string[][]' });
    expect(kinds.hasOwnProperty).toBeUndefined();
    expect(validateProgram(JSON.parse(JSON.stringify(result.program)))).toStrictEqual(result);
  });

  test.each([
    { nodeId: 'table', prop: 'columns' },
    { nodeId: 'table', prop: 'rows' },
    { nodeId: 'text', prop: 'content' },
  ])('拒绝将同一集合输出绑定到不兼容的 $prop', ({ nodeId, prop }) => {
    expect(validateProgram({ ...input, targets: [series, { ...series, nodeId, prop }] })).toMatchObject({
      ok: false, error: { path: '$.targets[1].output', nodeId, message: '同一输出的目标属性类型必须一致' },
    });
  });

  test('静态集合属性只能由输出派生', () => {
    const targets = [{ nodeId: 'chart', prop: 'values', state: 'n' }];
    expect(validateProgram({ ...input, states: { n: 1 }, targets })).toMatchObject({
      ok: false, error: { path: '$.targets[0].state', nodeId: 'chart' },
    });
    expect(validateProgram({ ...input, states: { n: [1] }, targets })).toMatchObject({
      ok: false, error: { path: '$.targets[0].state', nodeId: 'chart' },
    });
  });

  test('即使声明派生目标，模板集合仍须满足静态约束', () => {
    expect(validateProgram({
      ...input, root: node('chart', 'BarChart', { label: '样本', labels, values: [1] }), targets: [series],
    })).toMatchObject({
      ok: false, error: { path: '$.root.props.values', nodeId: 'chart' },
    });
  });
});

describe('结构化状态与动态视图声明', () => {
  const states = { tasks: [{ id: 'a', done: false }], count: 0 };
  const root = box('root', [node('summary', 'Text', { content: '任务' })]);
  const view = {
    id: 'task-view', parentId: 'root', index: 1, source: 'return state.tasks;',
    templates: [
      { type: 'Row', props: { gap: 'sm' }, dynamic: [] },
      { type: 'Checkbox', props: { label: '完成' }, dynamic: ['checked'], writes: ['tasks', 'count'] },
      { type: 'Slider', props: { label: '评分', min: 50, max: 60 }, dynamic: ['value'], writes: ['tasks'] },
    ],
  };

  test('接收可插入静态子节点之后的视图，保留声明顺序并复制输入', () => {
    const input = snapshot({ states, root, views: [view] });
    const result = validateProgram(input);
    expect(result).toStrictEqual({ ok: true, program: input });
    if (result.ok) {
      expect(result.program.states.tasks).not.toBe(states.tasks);
      expect(result.program.views?.[0].templates).not.toBe(view.templates);
    }
  });

  test('点击动作可写结构化状态，静态标量属性不能直接绑定它', () => {
    const action = { source: 'return { tasks: [] };', writes: ['tasks'] };
    const input = snapshot({
      states, root: node('clear', 'Button', { label: '清除', onClick: 'clear' }),
      bindings: [{ nodeId: 'clear', eventId: 'clear', state: 'tasks', action }],
    });
    expect(validateProgram(input).ok).toBe(true);
    expect(validateProgram(snapshot({ states, root, targets: [{ nodeId: 'summary', prop: 'content', state: 'tasks' }] })))
      .toMatchObject({ ok: false, error: { path: '$.targets[0].state' } });
  });

  test.each([
    [{ ...view, parentId: 'summary' }, '$.views[0].parentId'],
    [{ ...view, parentId: 'missing' }, '$.views[0].parentId'],
    [{ ...view, index: 2 }, '$.views[0].index'],
    [{ ...view, index: 0.5 }, '$.views[0].index'],
    [{ ...view, templates: [{ type: 'Markdown', props: { content: 'x' }, dynamic: [] }] }, '$.views[0].templates[0].type'],
    [{ ...view, templates: [{ type: 'Image', props: { alt: '' }, dynamic: ['asset'] }] }, '$.views[0].templates[0].dynamic[0]'],
    [{ ...view, templates: [{ type: 'Checkbox', props: { label: '完成', onChange: 'edit' }, dynamic: ['checked'] }] }, '$.views[0].templates[0].props.onChange'],
    [{ ...view, templates: [{ type: 'Value', props: { source: 'slider' }, dynamic: ['value'] }] }, '$.views[0].templates[0].props.source'],
    [{ ...view, templates: [{ type: 'Text', props: { content: 'x', id: 'id' }, dynamic: [] }] }, '$.views[0].templates[0].props.id'],
    [{ ...view, templates: [{ type: 'Text', props: { content: 'x' }, dynamic: ['content'] }] }, '$.views[0].templates[0].props.content'],
    [{ ...view, templates: [{ type: 'Text', props: { size: 'xl' }, dynamic: ['content'] }] }, '$.views[0].templates[0].props.size'],
    [{ ...view, templates: [{ type: 'Link', props: { href: 'http://example.com' }, dynamic: ['label'] }] }, '$.views[0].templates[0].props.href'],
    [{ ...view, templates: [{ type: 'Checkbox', props: { label: '完成' }, dynamic: ['checked'] }] }, '$.views[0].templates[0].writes'],
    [{ ...view, templates: [{ ...view.templates[1], writes: ['unknown'] }] }, '$.views[0].templates[0].writes[0]'],
    [{ ...view, templates: [{ ...view.templates[1], writes: ['tasks', 'tasks'] }] }, '$.views[0].templates[0].writes[1]'],
    [{ ...view, templates: [{ ...view.templates[0], writes: ['tasks'] }] }, '$.views[0].templates[0].writes'],
  ])('拒绝 %s 中的非法视图声明', (invalid, path) => {
    expect(validateProgram(snapshot({ states, root, views: [invalid] }))).toMatchObject({ ok: false, error: { path } });
  });

  test('允许同一插入位置的多个视图，拒绝重复视图 ID', () => {
    expect(validateProgram(snapshot({ states, root, views: [view, { ...view, id: 'other' }] })).ok).toBe(true);
    expect(validateProgram(snapshot({ states, root, views: [view, view] }))).toMatchObject({
      ok: false, error: { path: '$.views[1].id' },
    });
  });

  test('对完整状态表采用累计大小与条目预算', () => {
    expect(validateProgram(snapshot({ states: { a: '界'.repeat(12000), b: '界'.repeat(12000) } }))).toMatchObject({
      ok: false, error: { message: expect.stringContaining('64 KiB') },
    });
    expect(validateProgram(snapshot({ states: { a: Array(2048).fill(true), b: Array(2048).fill(true) } }))).toMatchObject({
      ok: false, error: { message: expect.stringContaining('4096 个条目') },
    });
  });
});

describe('控件绑定', () => {
  test('按节点区分同名事件，覆盖五类载荷并允许禁用控件声明绑定', () => {
    const states = { amount: 2, text: '备注', checked: true, mode: '浅色' };
    const root = box('root', [
      node('slider', 'Slider', { label: '数量', onChange: 'event_1', value: 2 }),
      node('stepper', 'Stepper', { label: '步进', onChange: 'event_1', value: 2 }),
      node('input', 'Input', { label: '输入', onChange: 'event_1', value: '备注' }),
      node('textarea', 'Textarea', { label: '多行', onChange: 'event_1', value: '备注' }),
      node('checkbox', 'Checkbox', { label: '勾选', onChange: 'event_1', checked: true }),
      node('switch', 'Switch', { label: '开关', onChange: 'event_1', checked: true }),
      node('select', 'Select', { label: '选择', onChange: 'event_1', value: '浅色', options: ['浅色', '深色'] }),
      node('radio', 'RadioGroup', { label: '单选', onChange: 'event_1', value: '浅色', options: ['浅色', '深色'] }),
      node('segmented', 'SegmentedControl', { label: '分段', onChange: 'event_1', value: '浅色', options: ['浅色', '深色'] }),
      node('button', 'Button', { label: '按钮', onClick: 'event_1', disabled: true }),
    ]);
    const targets = [
      { nodeId: 'slider', prop: 'value', state: 'amount' }, { nodeId: 'stepper', prop: 'value', state: 'amount' },
      { nodeId: 'input', prop: 'value', state: 'text' }, { nodeId: 'textarea', prop: 'value', state: 'text' },
      { nodeId: 'checkbox', prop: 'checked', state: 'checked' }, { nodeId: 'switch', prop: 'checked', state: 'checked' },
      { nodeId: 'select', prop: 'value', state: 'mode' }, { nodeId: 'radio', prop: 'value', state: 'mode' },
      { nodeId: 'segmented', prop: 'value', state: 'mode' },
    ];
    const bindings = targets.map(({ nodeId, state }) => ({ nodeId, eventId: 'event_1', state }));
    const input = snapshot({ states, root, targets, bindings: [...bindings, { nodeId: 'button', eventId: 'event_1', state: 'checked', value: false }] });
    expect(validateProgram(input)).toMatchObject({ ok: true, program: { targets, bindings: input.bindings } });
  });

  test.each([
    { overrides: { bindings: [] }, path: '$.root.props.onChange', message: '缺少对应' },
    { overrides: { bindings: [{ ...sliderBinding, nodeId: 'missing' }] }, path: '$.bindings[0].nodeId', message: '节点不存在' },
    { overrides: { bindings: [{ ...sliderBinding, eventId: 'missing' }] }, path: '$.bindings[0].eventId', message: '事件未' },
    { overrides: { bindings: [{ ...sliderBinding, eventId: '1invalid' }] }, path: '$.bindings[0].eventId', message: '英文字母开头' },
    { overrides: { bindings: [{ ...sliderBinding, state: 'missing' }] }, path: '$.bindings[0].state', message: '状态未声明' },
    { overrides: { bindings: [sliderBinding, sliderBinding] }, path: '$.bindings[1].eventId', message: '不能重复' },
    { overrides: { bindings: [{ ...sliderBinding, value: 0 }] }, path: '$.bindings[0].value', message: '只有点击' },
    { overrides: { bindings: [{ ...sliderBinding, source: 'raw' }] }, path: '$.bindings[0].source', message: '未声明' },
    { overrides: { targets: [] }, path: '$.bindings[0].state', message: '直接读取同一状态' },
    { overrides: { outputs: ['other'], targets: [{ nodeId: 'temp', prop: 'value', output: 'other' }] }, path: '$.bindings[0].state', message: '直接读取同一状态' },
    { overrides: { states: { temperature: 20, unrelated: 1 }, bindings: [{ ...sliderBinding, state: 'unrelated' }] }, path: '$.bindings[0].state', message: '直接读取同一状态' },
    { overrides: { states: { temperature: 20, text: '20' }, bindings: [{ ...sliderBinding, state: 'text' }] }, path: '$.bindings[0].state', message: '载荷的类型' },
  ])('在 $path 诊断错误绑定', ({ overrides, path, message }) => {
    expect(validateProgram(temperature(overrides))).toMatchObject({ ok: false, error: { path, message: expect.stringContaining(message) } });
  });

  test.each([{ props: {}, message: '有限数值' }, { props: { value: '20' }, message: '点击常量' }])(
    '点击绑定需要兼容状态的常量', ({ props, message }) => {
      const input = snapshot({
        states: { temperature: 20 }, root: node('reset', 'Button', { label: '重置', onClick: 'reset' }),
        bindings: [{ nodeId: 'reset', eventId: 'reset', state: 'temperature', ...props }],
      });
      expect(validateProgram(input)).toMatchObject({
        ok: false, error: { path: '$.bindings[0].value', nodeId: 'reset', message: expect.stringContaining(message) },
      });
    },
  );
});

describe('控件动作', () => {
  const action = { source: 'return { temperature: state.$event, count: state.count + 1 };', writes: ['temperature', 'count'] };

  test('规范化受控变更和点击动作，两者可声明多个标量状态', () => {
    const bindings = [
      { ...sliderBinding, action },
      { nodeId: 'reset', eventId: 'reset', state: 'temperature',
        action: { source: 'return { temperature: 20, count: 0 };', writes: ['temperature', 'count'] } },
    ];
    const input = temperature({
      states: { temperature: 20, count: 0 },
      root: box('root', [slider, node('reset', 'Button', { label: '重置', onClick: 'reset' })]), bindings,
    });
    expect(validateProgram(input)).toMatchObject({ ok: true, program: { bindings } });
  });

  test.each([
    { binding: { ...sliderBinding, action, value: 0 }, field: 'action' },
    { binding: { ...sliderBinding, action: { ...action, source: 1 } }, field: 'action.source' },
    { binding: { ...sliderBinding, action: { ...action, writes: [] } }, field: 'action.writes' },
    { binding: { ...sliderBinding, action: { ...action, writes: ['count'] } }, field: 'action.writes' },
    { binding: { ...sliderBinding, action: { ...action, writes: ['temperature', 'temperature'] } }, field: 'action.writes[1]' },
    { binding: { ...sliderBinding, action: { ...action, writes: ['temperature', 'missing'] } }, field: 'action.writes[1]' },
    { binding: { ...sliderBinding, action: { ...action, writes: ['temperature', '$event'] } }, field: 'action.writes[1]' },
    { binding: { nodeId: 'temp', eventId: 'change_temp', action }, field: 'state' },
    { binding: { ...sliderBinding, state: 'count', action }, field: 'state' },
  ])('在 $field 拒绝无效动作', ({ binding, field }) => {
    expect(validateProgram(temperature({ states: { temperature: 20, count: 0 }, bindings: [binding] }))).toMatchObject({
      ok: false, error: { path: `$.bindings[0].${field}`, nodeId: 'temp' },
    });
  });

  test('保留瞬时载荷名称', () => {
    expect(validateProgram(snapshot({ states: { $event: 20 } }))).toMatchObject({
      ok: false, error: { path: '$.states.$event' },
    });
  });
});

describe('程序数据和预算', () => {
  test('接受没有原型的数据对象', () => {
    const states = Object.assign(Object.create(null), { temperature: 20 });
    expect(validateProgram(Object.assign(Object.create(null), temperature({ states }))).ok).toBe(true);
  });

  test('拒绝访问器、非数据字段和继承属性', () => {
    const read = vi.fn(() => 'test-marker');
    const getter = Object.defineProperty(snapshot(), 'source', { get: read });
    const sparse = snapshot({ bindings: Array(1) });
    const states = Object.create({ temperature: 20 });
    const symbol = snapshot({ states: { [Symbol('hidden')]: 1 } });
    const functionValue = snapshot({ states: { n: () => 20 } });
    expect(validateProgram(getter)).toMatchObject({ ok: false, error: { path: '$.source' } });
    expect(read).not.toHaveBeenCalled();
    expect(validateProgram(sparse)).toMatchObject({ ok: false, error: { path: '$.bindings[0]' } });
    expect(validateProgram(temperature({ states }))).toMatchObject({ ok: false, error: { path: '$.states' } });
    expect(validateProgram(symbol)).toMatchObject({ ok: false, error: { path: '$.states[Symbol(hidden)]' } });
    expect(validateProgram(functionValue)).toMatchObject({ ok: false, error: { path: '$.states.n' } });
  });

  test('循环模板被拒绝并提供路径', () => {
    const root = box('cyclic', []);
    root.children.push(root);
    expect(validateProgram(snapshot({ root }))).toMatchObject({
      ok: false, error: { path: '$.root.children[0]', message: expect.stringContaining('循环引用') },
    });
  });

  test('按序列化后的 UTF-8 字节审查快照大小，包括中文和转义字符', () => {
    const base = snapshot({ source: '', root: node('message', 'Text', { content: 'ready' }) });
    const remainder = 256 * 1024 - JSON.stringify(base).length;
    expect(validateProgram({ ...base, source: 'a'.repeat(remainder) }).ok).toBe(true);
    for (const source of ['a'.repeat(remainder + 1), '界'.repeat(Math.floor(remainder / 3) + 1), '"'.repeat(Math.floor(remainder / 2) + 1)]) {
      const result = validateProgram({ ...base, source });
      expect(result).toMatchObject({ ok: false, error: { message: expect.stringContaining('256 KiB') } });
    }
  });

  test('模板最多 1,024 个节点', () => {
    const children = Array.from({ length: 1023 }, (_, index) => node(`n${index}`, 'Text', { content: '' }));
    expect(validateProgram(snapshot({ root: box('root', children) })).ok).toBe(true);
    expect(validateProgram(snapshot({ root: box('root', [...children, node('too-many', 'Text', { content: '' })]) }))).toMatchObject({
      ok: false, error: { path: '$.root.children[1023]', nodeId: 'too-many', message: expect.stringContaining('1024') },
    });
  });

  test('模板最多 64 层', () => {
    let root: unknown = node('leaf', 'Text', { content: '深层文本' });
    for (let level = 2; level <= 64; level++) {
      root = box(`depth-${level}`, [root]);
    }
    expect(validateProgram(snapshot({ root })).ok).toBe(true);
    expect(validateProgram(snapshot({ root: box('too-deep', [root]) }))).toMatchObject({
      ok: false, error: { path: `$.root${'.children[0]'.repeat(64)}`, nodeId: 'leaf', message: expect.stringContaining('64 层') },
    });
  });
});
