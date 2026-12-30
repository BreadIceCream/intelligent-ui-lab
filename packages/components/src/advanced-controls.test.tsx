// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Combobox, MultiSelect, NumberInput, RangeSlider, Tabs } from './advanced-controls';

afterEach(cleanup);

it('数值输入保留有效小数，忽略临时、越界和未对齐的文本', () => {
  const onChange = vi.fn();
  function Example({ disabled }: { disabled?: boolean }) {
    const [value, setValue] = useState(0.25);
    return <NumberInput label="价格" min={0} max={1} step={0.25} value={value} prefix="¥" unit="元"
      disabled={disabled} onChange={next => { onChange(next); setValue(next); }} />;
  }
  const { rerender } = render(<Example />);
  const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: '价格' });
  expect(input.getAttribute('aria-valuetext')).toBe('¥0.25 元');
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: '1.25' } });
  fireEvent.change(input, { target: { value: '0.3' } });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.blur(input);
  expect(input.value).toBe('0.25');

  fireEvent.change(input, { target: { value: '0.5' } });
  expect(onChange.mock.calls).toEqual([[0.5]]);
  expect(input.getAttribute('aria-valuenow')).toBe('0.5');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(onChange.mock.calls).toEqual([[0.5], [0.75]]);
  rerender(<Example disabled />);
  expect(input.disabled).toBe(true);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(onChange).toHaveBeenCalledTimes(2);
});

it('区间滑块以键盘调节端点，提交独立数值对且不跨越', () => {
  const onChange = vi.fn();
  function Example() {
    const [value, setValue] = useState<[number, number]>([2, 4]);
    return <RangeSlider label="重量" value={value} min={0} max={10} step={2} unit="kg" tone="accent"
      showBounds={false} onChange={next => { onChange(next); setValue(next); }} />;
  }
  const { container } = render(<Example />);
  const group = screen.getByRole('group', { name: '重量' });
  const lower = within(group).getByRole('slider', { name: '重量下限' });
  const upper = within(group).getByRole('slider', { name: '重量上限' });
  expect(lower.getAttribute('aria-valuetext')).toBe('2 kg');
  expect(container.querySelector('.iui-range-bounds')).toBeNull();
  fireEvent.keyDown(upper, { key: 'ArrowLeft' });
  expect(onChange.mock.calls).toEqual([[[2, 2]]]);
  fireEvent.keyDown(upper, { key: 'ArrowLeft' });
  expect(onChange).toHaveBeenCalledOnce();
  fireEvent.keyDown(lower, { key: 'Home' });
  expect(onChange.mock.calls).toEqual([[[2, 2]], [[0, 2]]]);
  expect(group.textContent).toContain('0–2 kg');
});

it('区间只把可见读数四舍五入为两位，操作保留端点精度', () => {
  const onChange = vi.fn();
  const { container } = render(<RangeSlider label="浓度" min={0} max={2} step={0.001}
    value={[0.125, 1.5]} unit="%" onChange={onChange} />);
  expect(container.querySelector('.iui-range-display')?.textContent).toBe('0.13–1.50 %');
  const input = screen.getByRole('slider', { name: '浓度下限' });
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  expect(onChange).toHaveBeenCalledWith([0.126, 1.5]);
});

it('区间在改用键盘输入后仍遵守滑轨的隐式整步或小数自由步进', () => {
  const onChange = vi.fn();
  const show = (value: number[]) => <RangeSlider label="跨域区间" value={value} min={-1e308} max={1e308} onChange={onChange} />;
  const { rerender } = render(show([0, 1]));
  const low = screen.getByRole('spinbutton', { name: '跨域区间下限' });
  fireEvent.change(low, { target: { value: '-2.5' } });
  expect(onChange).not.toHaveBeenCalled();
  rerender(show([0.5, 1]));
  fireEvent.change(low, { target: { value: '-3.5' } });
  expect(onChange).toHaveBeenCalledWith([-3.5, 1]);
});

it('区间超出位置计算的有限精度时仍可通过命名端点准确修改', () => {
  const onChange = vi.fn();
  render(<RangeSlider label="数值区间" value={[0, 1]} min={-1e308} max={1e308} onChange={onChange} />);
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.getByRole('spinbutton', { name: '数值区间上限' })).toBeDefined();
  fireEvent.change(screen.getByRole('spinbutton', { name: '数值区间下限' }), { target: { value: '-2' } });
  expect(onChange.mock.calls).toEqual([[[-2, 1]]]);
});

const trains = [
  { label: '普快 60 分钟', value: '60' },
  { label: '高铁 30 分钟', value: '30' },
  { label: '专线 30 分钟', value: 'express' },
] as const;

it('搜索框用中文标签筛选，以键盘提交实际值并保留原控件焦点', async () => {
  const onChange = vi.fn();
  function Example() {
    const [value, setValue] = useState('60');
    return <Combobox label="车次" options={trains} value={value} size="lg"
      onChange={next => { onChange(next); setValue(next); }} />;
  }
  const { unmount } = render(<Example />);
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: '车次' });
  expect(field.value).toBe('普快 60 分钟');
  act(() => field.focus());
  fireEvent.input(field, { inputType: 'insertText', target: { value: '高铁' } });
  const list = await screen.findByRole('listbox', { name: '车次' });
  expect(list.closest('.iui-combobox-popup')?.getAttribute('data-size')).toBe('lg');
  expect(within(list).getAllByRole('option').map(item => item.textContent)).toEqual(['高铁 30 分钟']);
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  expect(onChange.mock.calls).toEqual([['30']]);
  expect(field.value).toBe('高铁 30 分钟');
  expect(document.activeElement).toBe(field);

  fireEvent.input(field, { inputType: 'insertText', target: { value: '轮船' } });
  expect(await screen.findByText('没有匹配的选项。')).toBeDefined();
  fireEvent.keyDown(field, { key: 'Escape' });
  await waitFor(() => expect(field.value).toBe('高铁 30 分钟'));
  expect(onChange).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole('button', { name: '展开车次选项' }));
  await screen.findByRole('listbox');
  unmount();
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('多选提交真实值数组，可移除已选项，也可清空', async () => {
  const onChange = vi.fn();
  function Example() {
    const [value, setValue] = useState(['60']);
    return <MultiSelect label="车次" options={trains} value={value} size="sm" placeholder="搜列车"
      onChange={next => { onChange(next); setValue(next); }} />;
  }
  render(<Example />);
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: '车次' });
  expect(field.placeholder).toBe('搜列车');
  act(() => field.focus());
  fireEvent.input(field, { inputType: 'insertText', target: { value: '30 分钟' } });
  const list = await screen.findByRole('listbox', { name: '车次' });
  expect(list.closest('.iui-combobox-popup')?.getAttribute('data-size')).toBe('sm');
  expect(list.getAttribute('aria-multiselectable')).toBe('true');
  expect(within(list).getAllByRole('option')).toHaveLength(2);
  fireEvent.click(within(list).getByRole('option', { name: '高铁 30 分钟' }));
  expect(onChange.mock.calls).toEqual([[['60', '30']]]);
  expect(within(list).getByRole('option', { name: '高铁 30 分钟', selected: true })).toBeDefined();
  fireEvent.keyDown(field, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(onChange).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '移除普快 60 分钟' }));
  fireEvent.click(screen.getByRole('button', { name: '移除高铁 30 分钟' }));
  expect(onChange.mock.calls).toEqual([[['60', '30']], [['30']], [[]]]);
  expect(screen.queryByRole('button', { name: /^移除/ })).toBeNull();
});

it('搜索浮层留在原生对话框的作用域内，禁用后不打开', async () => {
  const onChange = vi.fn();
  const pane = (disabled: boolean) => (
    <dialog open aria-label="回放">
      <Combobox label="车次" options={trains} value="60" onChange={onChange} disabled={disabled} />
    </dialog>
  );
  const { rerender } = render(pane(false));
  const scope = screen.getByRole('dialog', { name: '回放' });
  fireEvent.click(within(scope).getByRole('button', { name: '展开车次选项' }));
  expect(await within(scope).findByRole('listbox', { name: '车次' })).toBeDefined();
  const field = within(scope).getByRole<HTMLInputElement>('combobox', { name: '车次' });
  fireEvent.keyDown(field, { key: 'Escape' });
  await waitFor(() => expect(within(scope).queryByRole('listbox')).toBeNull());
  rerender(pane(true));
  expect(field.disabled).toBe(true);
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(within(scope).queryByRole('listbox')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

function tapPickerOnTouch(element: HTMLElement) {
  const pointer = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, width: 8, height: 8 };
  fireEvent.pointerDown(element, pointer);
  fireEvent.pointerUp(element, pointer);
  const allowsNativeMouseDown = fireEvent.mouseDown(element, { button: 0 });
  fireEvent.mouseUp(element, { button: 0 });
  fireEvent.click(element, { button: 0, detail: 1 });
  return allowsNativeMouseDown;
}

it.each([
  { picker: 'Combobox', dismissal: '外部点按' },
  { picker: 'MultiSelect', dismissal: '外部点按' },
  { picker: 'Combobox', dismissal: 'Escape' },
  { picker: 'MultiSelect', dismissal: 'Escape' },
])('$picker 触屏重复点按可继续搜索，$dismissal 收起后不会自行打开', async ({ picker, dismissal }) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const onChange = vi.fn();
  const label = '车次';
  try {
    render(<>
      {picker === 'Combobox' ? <Combobox label={label} value="60" options={trains} onChange={onChange} />
        : <MultiSelect label={label} value={['60']} options={trains} onChange={onChange} />}
      <p>选择器外部</p>
    </>);
    const field = screen.getByRole<HTMLInputElement>('combobox', { name: label });
    const outside = screen.getByText('选择器外部');
    const settleTouchOpen = () => act(async () => { await vi.advanceTimersByTimeAsync(150); });

    act(() => field.focus());
    tapPickerOnTouch(field);
    await settleTouchOpen();
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(tapPickerOnTouch(field)).toBe(true);
    fireEvent.input(field, { inputType: 'insertText', target: { value: '高铁' } });
    const list = screen.getByRole('listbox', { name: label });
    expect(within(list).getAllByRole('option').map(option => option.textContent)).toEqual(['高铁 30 分钟']);

    if (dismissal === 'Escape') fireEvent.keyDown(field, { key: 'Escape' });
    else tapPickerOnTouch(outside);
    expect(field.getAttribute('aria-expanded')).toBe('false');
    await settleTouchOpen();
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox', { name: label })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    if (dismissal === 'Escape') expect(document.activeElement).toBe(field);

    tapPickerOnTouch(field);
    await settleTouchOpen();
    expect(within(screen.getByRole('listbox', { name: label }))
      .getByRole('option', { name: '普快 60 分钟', selected: true })).toBeDefined();
  } finally {
    vi.useRealTimers();
  }
});

it('标签通过方向键移动焦点，激活时卸载旧面板并提交实际值', async () => {
  const onChange = vi.fn();
  const mount = vi.fn(), unmount = vi.fn();
  function Panel({ name }: { name: string }) {
    useEffect(() => {
      mount(name);
      return () => { unmount(name); };
    }, [name]);
    return <button type="button">{name}</button>;
  }
  function Example() {
    const [value, setValue] = useState('60');
    return <Tabs label="比较车次" options={trains.slice(0, 2)} value={value} variant="pill"
      onChange={next => { onChange(next); setValue(next); }}>
      {[<Panel key="regular" name="普快详情" />, <Panel key="high-speed" name="高铁详情" />]}
    </Tabs>;
  }
  render(<Example />);
  const list = screen.getByRole('tablist', { name: '比较车次' });
  const [regular, faster] = within(list).getAllByRole('tab');
  expect(mount.mock.calls).toEqual([['普快详情']]);
  expect(screen.getByRole('tabpanel', { name: '普快 60 分钟' })).toBeDefined();
  expect(screen.queryByRole('button', { name: '高铁详情' })).toBeNull();
  act(() => regular.focus());
  fireEvent.keyDown(regular, { key: 'ArrowRight' });
  await waitFor(() => expect(document.activeElement).toBe(faster));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(faster);
  expect(onChange.mock.calls).toEqual([['30']]);
  expect(unmount.mock.calls).toEqual([['普快详情']]);
  expect(screen.queryByRole('button', { name: '普快详情' })).toBeNull();
  expect(screen.getByRole('tabpanel', { name: '高铁 30 分钟' })).toBeDefined();
});
