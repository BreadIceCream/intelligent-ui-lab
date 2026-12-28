// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { componentTypes } from '@iui/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customPrimitiveProps } from '../../../../fixtures/primitives';
import { Playground } from './Playground';

beforeEach(() => { window.history.replaceState(null, '', '/#components'); });
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function selectSample(name: string) {
  const open = screen.queryByRole('button', { name: '打开组件目录' });
  if (open) fireEvent.click(open);
  const directory = within(screen.getByRole('navigation', { name: '组件目录' }));
  // 在不断扩展的目录中先定位名称，再在对应条目内核对按钮语义。
  const entry = directory.getByText(name, { exact: true }).closest('li');
  if (!entry) throw new Error(`找不到样本 ${name}`);
  fireEvent.click(within(entry).getByRole('button', { name }));
}

async function selectDeferredSample(name: 'RangeSlider' | 'NumberInput' | 'Tabs' | 'Combobox' | 'MultiSelect') {
  selectSample(name);
  // 让 Vitest 完成本次选择触发的真实模块加载，再核对渲染与事件。
  await act(async () => { await vi.dynamicImportSettled(); });
  return within(screen.getByTestId('tree-preview'));
}

function openInspector() {
  fireEvent.click(screen.getByLabelText('打开检查器', { selector: 'button' }));
}

function editor() {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: '节点树 JSON' });
}

function preset(name: '默认' | '自定义') {
  return within(screen.getByRole('group', { name: '样本外观' })).getByRole('button', { name });
}

function apply(source: string) {
  fireEvent.change(editor(), { target: { value: source } });
  fireEvent.click(within(screen.getByLabelText('检查器')).getByRole('button', { name: '应用到预览' }));
}

function latestEvent() {
  return JSON.parse(screen.getByTestId('latest-event').textContent ?? 'null');
}

function amounts() {
  return Array.from(screen.getByTestId('tree-preview').querySelectorAll('.iui-value'), (node) => node.textContent);
}

describe('Playground', () => {
  it('shows a diagnostic on the initial invalid tree and can load a sample', () => {
    render(<Playground initialSource={JSON.stringify({ id: 'bad', type: 'Unknown', props: {} })} />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('$.type');
    expect(alert.textContent).toContain('bad');
    expect(screen.queryByTestId('tree-preview')).toBeNull();

    selectSample('Markdown');

    expect(screen.queryByRole('alert')).toBeNull();
    const preview = within(screen.getByTestId('tree-preview'));
    expect(preview.getByRole('heading', { name: '手冲咖啡笔记' })).toBeDefined();
    expect(preview.queryByRole('slider')).toBeNull();
    expect(preview.queryByRole('button')).toBeNull();
  });

  it('preserves the last valid tree, live value and event binding after a rejected draft', () => {
    render(<Playground />);
    selectSample('温度调节');
    openInspector();

    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '摄氏温度' });
    fireEvent.change(slider, { target: { value: '21' } });
    expect(latestEvent()).toEqual({ type: 'change', nodeId: 'n2', eventId: 'event_1', value: 21 });

    apply(JSON.stringify({
      id: 'bad',
      type: 'Box',
      props: {},
      children: [
        { id: 'n2', type: 'Slider', props: { value: 90, label: '草稿滑块', onChange: 'replacement' } },
        { id: 'broken', type: 'Unknown', props: {} },
      ],
    }));

    expect(screen.getByRole('alert').textContent).toContain('$.children[1].type');
    expect(screen.queryByRole('slider', { name: '草稿滑块' })).toBeNull();
    expect(screen.getByRole('slider', { name: '摄氏温度' })).toBe(slider);
    expect(slider.value).toBe('21');
    expect(screen.getByTestId('event-count').textContent).toBe('1');

    fireEvent.change(slider, { target: { value: '24' } });
    expect(latestEvent()).toEqual({ type: 'change', nodeId: 'n2', eventId: 'event_1', value: 24 });
    expect(screen.getByTestId('event-count').textContent).toBe('2');
    expect(within(screen.getByTestId('tree-preview')).getByText('24')).toBeDefined();

    apply(JSON.stringify({ id: 'recovered', type: 'Markdown', props: { content: '## 已恢复' } }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: '已恢复' })).toBeDefined();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByTestId('latest-event')).toBeNull();
  });

  it('clears temporary inputs and recorded events when changing samples', () => {
    render(<Playground />);
    openInspector();

    fireEvent.change(screen.getByRole('slider', { name: '份数' }), { target: { value: '6' } });
    selectSample('Button');
    expect(screen.queryByTestId('latest-event')).toBeNull();
    fireEvent.click(within(screen.getByTestId('tree-preview')).getByRole('button', { name: '添加到清单' }));
    expect(latestEvent()).toEqual({ type: 'click', nodeId: 'button', eventId: 'event_add_item' });
    expect(screen.getByTestId('event-count').textContent).toBe('1');

    selectSample('食谱配方');
    expect(screen.getByRole<HTMLInputElement>('slider', { name: '份数' }).value).toBe('3');
    expect(screen.queryByTestId('latest-event')).toBeNull();
    expect(screen.getByTestId('event-count').textContent).toBe('0');
  });

  it('reports malformed JSON and allows restoring the active sample', () => {
    render(<Playground />);
    openInspector();

    apply('{');
    expect(screen.getByRole('alert').textContent).toContain('JSON 格式无效');
    expect(screen.getByRole('slider', { name: '份数' })).toBeDefined();

    fireEvent.change(screen.getByRole('textbox', { name: '节点树 JSON' }), { target: { value: '{}' } });
    expect(screen.getByRole('alert').textContent).toContain('上次提交失败');

    fireEvent.click(within(screen.getByLabelText('检查器')).getByRole('button', { name: '还原样本' }));
    fireEvent.click(within(screen.getByLabelText('确认还原样本')).getByRole('button', { name: '放弃草稿并还原' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(JSON.parse(editor().value).id).toBe('recipe');
  });

  it('resets editor scroll when reselecting a sample but preserves it on apply', () => {
    render(<Playground />);
    openInspector();

    const input = editor();
    input.scrollTop = 120;
    input.scrollLeft = 40;
    fireEvent.scroll(input);

    fireEvent.click(screen.getByRole('button', { name: '应用到预览' }));
    expect([input.scrollTop, input.scrollLeft]).toEqual([120, 40]);

    selectSample('食谱配方');
    const reloaded = editor();
    expect([reloaded.scrollTop, reloaded.scrollLeft]).toEqual([0, 0]);
  });

  it.each(componentTypes)('offers two editable valid %s roots', (type) => {
    render(<Playground />);
    selectSample(type);
    openInspector();

    const inspector = within(screen.getByRole('complementary', { name: '检查器' }));
    const switcher = within(screen.getByRole('group', { name: '样本外观' }));
    const standard = switcher.getByRole('button', { name: '默认' });
    const custom = switcher.getByRole('button', { name: '自定义' });
    const source = () => JSON.parse(inspector.getByRole<HTMLTextAreaElement>('textbox', { name: '节点树 JSON' }).value);
    const defaults = source();
    expect(defaults.type).toBe(type);
    expect(standard.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('tree-preview').firstElementChild).not.toBeNull();

    fireEvent.click(custom);
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    expect(source()).toMatchObject({ type, props: customPrimitiveProps[type] });
    expect(screen.getByTestId('tree-preview').firstElementChild).not.toBeNull();
    expect(inspector.queryByRole('alert')).toBeNull();

    fireEvent.click(standard);
    expect(standard.getAttribute('aria-pressed')).toBe('true');
    expect(source()).toEqual(defaults);
  });

  it('asks before discarding a draft and leaves it intact when the switch is cancelled', () => {
    render(<Playground />);
    selectSample('Box');
    openInspector();

    const draft = '{"id":"unsaved","type":"Text","props":{"content":"未提交的文字"}}';
    fireEvent.change(editor(), { target: { value: draft } });
    fireEvent.click(preset('自定义'));
    const warning = within(screen.getByRole('group', { name: '确认切换样本' }));
    expect(preset('默认').getAttribute('aria-pressed')).toBe('true');
    expect(editor().value).toBe(draft);

    fireEvent.click(warning.getByRole('button', { name: '取消' }));
    expect(editor().value).toBe(draft);

    fireEvent.click(preset('自定义'));
    fireEvent.click(screen.getByRole('button', { name: '放弃草稿并切换' }));
    expect(preset('自定义').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(editor().value)).toMatchObject({ type: 'Box', props: customPrimitiveProps.Box });
  });

  it('restores the selected preset after an edit and starts the next component from its default', () => {
    render(<Playground />);
    expect(screen.queryByRole('group', { name: '样本外观' })).toBeNull();
    selectSample('Button');
    openInspector();
    fireEvent.click(preset('自定义'));
    const source = JSON.parse(editor().value);
    apply(JSON.stringify({ ...source, props: { ...source.props, label: '已应用修改' } }));
    expect(screen.getByRole('button', { name: '已应用修改' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: '还原样本' }));
    expect(preset('自定义').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(editor().value)).toEqual(source);
    expect(screen.getByRole('button', { name: '添加到清单' })).toBeDefined();

    selectSample('Input');
    expect(preset('默认').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(editor().value).props).not.toHaveProperty('size');
  });

  it('delivers the original slider event at a custom stepped value', () => {
    render(<Playground />);
    selectSample('Slider');
    openInspector();
    fireEvent.click(preset('自定义'));

    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '冲煮水温' });
    expect(slider.step).toBe('4');
    fireEvent.change(slider, { target: { value: '96' } });
    expect(slider.value).toBe('96');
    expect(slider.step).toBe('4');
    expect(latestEvent()).toEqual({ type: 'change', nodeId: 'slider', eventId: 'event_brew_temperature', value: 96 });
  });

  it('filters the grouped directory by English or Chinese name and clears empty results', () => {
    render(<Playground />);
    fireEvent.click(screen.getByRole('button', { name: '打开组件目录' }));
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '查找组件' });
    const directory = within(screen.getByRole('navigation', { name: '组件目录' }));

    fireEvent.change(search, { target: { value: 'stEpPeR' } });
    expect(directory.getAllByRole('button').map((button) => button.textContent)).toEqual(['Stepper']);
    expect(directory.getByRole('heading', { name: '输入与操作' })).toBeDefined();

    fireEvent.change(search, { target: { value: '步进' } });
    expect(directory.getByRole('button', { name: 'Stepper' })).toBeDefined();
    expect(directory.queryByRole('button', { name: 'Slider' })).toBeNull();
    selectSample('Stepper');
    expect(screen.getByRole('group', { name: '冲煮杯数' })).toBeDefined();

    fireEvent.change(search, { target: { value: '不存在的组件' } });
    expect(directory.getByRole('status').textContent).toBe('未找到匹配的样本或组件。');
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
    expect(directory.queryByRole('status')).toBeNull();
    expect(directory.getByRole('button', { name: '出行预算' })).toBeDefined();
  });

  it('describes a primitive outside the rendered tree and leaves the recipe unadorned', () => {
    render(<Playground />);
    selectSample('Divider');

    const title = screen.getByRole('heading', { name: '分隔线' });
    const tree = screen.getByTestId('tree-preview');
    expect(tree.contains(title)).toBe(false);
    expect(screen.getByText('用于分开相邻内容，宽度跟随父容器。')).toBeDefined();
    expect(within(tree).getByRole('separator')).toBeDefined();

    selectSample('食谱配方');
    expect(screen.queryByRole('heading', { name: '分隔线' })).toBeNull();
    expect(screen.getByRole('heading', { name: '松饼食谱' })).toBeDefined();
  });

  it('maintains string and boolean values across renders and emits their exact event payloads', () => {
    render(<Playground />);
    openInspector();

    selectSample('Input');
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: '咖啡豆名称' });
    fireEvent.change(name, { target: { value: '云南咖啡' } });
    expect(name.value).toBe('云南咖啡');
    expect(latestEvent()).toEqual({ type: 'input', nodeId: 'input', eventId: 'event_coffee_name', value: '云南咖啡' });

    selectSample('Checkbox');
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: '预先润湿滤纸' });
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(latestEvent()).toEqual({ type: 'check', nodeId: 'checkbox', eventId: 'event_wet_filter', value: true });
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(latestEvent()).toEqual({ type: 'check', nodeId: 'checkbox', eventId: 'event_wet_filter', value: false });

    selectSample('Select');
    const grind = screen.getByRole('combobox', { name: '研磨粗细' });
    fireEvent.click(grind);
    fireEvent.click(screen.getByRole('option', { name: '粗研磨' }));
    expect(grind.textContent).toBe('粗研磨');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(latestEvent()).toEqual({ type: 'select', nodeId: 'select', eventId: 'event_grind_size', value: '粗研磨' });
  });

  it('keeps the new controlled input values in sync with their typed events', () => {
    render(<Playground />);
    openInspector();

    selectSample('Switch');
    const reminder = screen.getByRole<HTMLInputElement>('switch', { name: '显示水温提醒' });
    fireEvent.click(reminder);
    expect(reminder.checked).toBe(true);
    expect(latestEvent()).toEqual({ type: 'check', nodeId: 'switch', eventId: 'event_temperature_reminder', value: true });

    selectSample('Textarea');
    const notes = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '冲煮笔记' });
    const value = '水温 92°C\n冲煮 2 分钟';
    fireEvent.change(notes, { target: { value } });
    expect(notes.value).toBe(value);
    expect(latestEvent()).toEqual({ type: 'input', nodeId: 'textarea', eventId: 'event_brew_notes', value });

    selectSample('RadioGroup');
    const natural = screen.getByRole<HTMLInputElement>('radio', { name: '原色滤纸' });
    fireEvent.click(natural);
    expect(natural.checked).toBe(true);
    expect(latestEvent()).toEqual({ type: 'select', nodeId: 'radio-group', eventId: 'event_filter_paper', value: '原色滤纸' });

    selectSample('SegmentedControl');
    const iced = screen.getByRole<HTMLInputElement>('radio', { name: '冰饮' });
    fireEvent.click(iced);
    expect(iced.checked).toBe(true);
    expect(latestEvent()).toEqual({ type: 'select', nodeId: 'segmented-control', eventId: 'event_brew_style', value: '冰饮' });
  });

  it('submits and renders the range, fractional number and active tab in their individual previews', async () => {
    render(<Playground />);
    openInspector();

    await selectDeferredSample('RangeSlider');
    fireEvent.click(preset('自定义'));
    const lower = within(screen.getByTestId('tree-preview')).getByRole('slider', { name: '冲煮水温区间下限' });
    fireEvent.keyDown(lower, { key: 'ArrowRight' });
    expect(lower.getAttribute('aria-valuetext')).toBe('92 °C');
    expect(latestEvent()).toEqual({ type: 'range', nodeId: 'range-slider', eventId: 'event_temperature_range', value: [92, 96] });

    await selectDeferredSample('NumberInput');
    fireEvent.click(preset('自定义'));
    const grams = within(screen.getByTestId('tree-preview')).getByRole<HTMLInputElement>('spinbutton', { name: '咖啡粉重量' });
    fireEvent.change(grams, { target: { value: '15.5' } });
    expect(grams.getAttribute('aria-valuetext')).toBe('15.5 克');
    expect(latestEvent()).toEqual({ type: 'change', nodeId: 'number-input', eventId: 'event_coffee_grams', value: 15.5 });

    const tabs = await selectDeferredSample('Tabs');
    expect(tabs.getByRole('tabpanel', { name: '正在读' }).textContent).toContain('看不见的城市');
    fireEvent.click(screen.getByRole('tab', { name: '待读' }));
    expect(screen.getByRole('tabpanel', { name: '待读' }).textContent).toContain('海边的房间');
    expect(screen.queryByText('《看不见的城市》')).toBeNull();
    expect(latestEvent()).toEqual({ type: 'select', nodeId: 'tabs', eventId: 'event_reading_tab', value: 'queued' });
  });

  it('renders choice labels while search and multiple selection submit separate identifiers', async () => {
    render(<Playground />);
    openInspector();
    const combobox = await selectDeferredSample('Combobox');
    const origin = combobox.getByRole<HTMLInputElement>('combobox', { name: '咖啡豆产区' });
    act(() => origin.focus());
    fireEvent.input(origin, { inputType: 'insertText', target: { value: '肯尼亚' } });
    const originList = await screen.findByRole('listbox', { name: '咖啡豆产区' });
    fireEvent.click(within(originList).getByRole('option', { name: '肯尼亚 涅里' }));
    await waitFor(() => expect(origin.value).toBe('肯尼亚 涅里'));
    expect(latestEvent()).toEqual({ type: 'select', nodeId: 'combobox', eventId: 'event_origin', value: 'nyeri' });

    const multiSelect = await selectDeferredSample('MultiSelect');
    fireEvent.click(multiSelect.getByRole('button', { name: '展开杯测风味选项' }));
    const list = await screen.findByRole('listbox', { name: '杯测风味' });
    fireEvent.click(within(list).getByRole('option', { name: '柑橘' }));
    fireEvent.click(within(list).getByRole('option', { name: '蜂蜜' }));
    expect(screen.getByRole('button', { name: '移除柑橘' })).toBeDefined();
    expect(screen.getByRole('button', { name: '移除蜂蜜' })).toBeDefined();
    expect(latestEvent()).toEqual({ type: 'multiSelect', nodeId: 'multi-select', eventId: 'event_flavor_notes', value: ['citrus', 'honey'] });
    fireEvent.click(screen.getByRole('button', { name: '移除柑橘' }));
    expect(screen.queryByRole('button', { name: '移除柑橘' })).toBeNull();
    expect(latestEvent()).toEqual({ type: 'multiSelect', nodeId: 'multi-select', eventId: 'event_flavor_notes', value: ['honey'] });
  });

  it('updates trip amounts from the stepper and restores the sample state', () => {
    render(<Playground />);
    selectSample('出行预算');
    openInspector();

    expect(screen.getByRole('heading', { name: '山湖徒步' })).toBeDefined();
    const breakdown = screen.getByText('费用明细').closest('details');
    expect(breakdown?.open).toBe(false);
    fireEvent.click(screen.getByText('费用明细'));
    expect(breakdown?.open).toBe(true);
    expect(amounts()).toEqual(['160 元', '76 元', '100 元', '336 元']);

    fireEvent.click(screen.getByRole('button', { name: '增加出行人数' }));
    expect(amounts()).toEqual(['240 元', '114 元', '150 元', '504 元']);
    expect(latestEvent()).toEqual({ type: 'change', nodeId: 'travelers', eventId: 'update_travelers', value: 3 });

    fireEvent.click(screen.getByRole('button', { name: '还原样本' }));
    expect(screen.getByText('费用明细').closest('details')?.open).toBe(false);
    expect(amounts()).toEqual(['160 元', '76 元', '100 元', '336 元']);
    expect(screen.queryByTestId('latest-event')).toBeNull();
  });

  it('removes an open select popup when reloading the same sample', () => {
    render(<Playground />);
    selectSample('Select');

    fireEvent.click(screen.getByRole('combobox', { name: '研磨粗细' }));
    expect(screen.getByRole('listbox')).toBeDefined();
    selectSample('Select');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('combobox', { name: '研磨粗细' }).textContent).toBe('中研磨');
  });

  it('scales the full recipe from the initial amounts and converts the temperature at its limits', () => {
    render(<Playground />);

    const servings = screen.getByRole('slider', { name: '份数' });
    const initial = ['150 克', '6 克', '15 克', '1 克', '180 毫升', '1 个', '20 克'];
    expect(amounts()).toEqual(initial);
    fireEvent.change(servings, { target: { value: '6' } });
    expect(amounts()).toEqual(['300 克', '12 克', '30 克', '2 克', '360 毫升', '2 个', '40 克']);
    fireEvent.change(servings, { target: { value: '1' } });
    expect(amounts()).toEqual(['50 克', '2 克', '5 克', '0.33 克', '60 毫升', '0.33 个', '6.67 克']);
    fireEvent.change(servings, { target: { value: '12' } });
    expect(amounts()).toEqual(['600 克', '24 克', '60 克', '4 克', '720 毫升', '4 个', '80 克']);
    fireEvent.change(servings, { target: { value: '3' } });
    expect(amounts()).toEqual(initial);

    selectSample('温度调节');
    const celsius = screen.getByRole('slider', { name: '摄氏温度' });
    for (const [value, result] of [['0', '32 °F'], ['30', '86 °F'], ['100', '212 °F']]) {
      fireEvent.change(celsius, { target: { value } });
      expect(amounts()).toEqual([result]);
    }
  });

  it('acknowledges button activation while the inspector is closed', () => {
    render(<Playground />);
    selectSample('Button');
    expect(screen.queryByRole('textbox', { name: '节点树 JSON' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '添加到清单' }));
    expect(screen.getByRole('status').textContent).toBe('已触发点击事件（第 1 次）');

    openInspector();
    expect(latestEvent()).toEqual({ type: 'click', nodeId: 'button', eventId: 'event_add_item' });
  });
});
