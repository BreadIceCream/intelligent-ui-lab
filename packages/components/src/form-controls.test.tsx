// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { RadioGroup, SegmentedControl, Stepper, Switch, Textarea } from './index';

afterEach(cleanup);

it('开关只交付布尔值，禁用时不变', () => {
  const onChange = vi.fn();
  const { rerender } = render(<Switch label="保存计划" checked={false} onChange={onChange} />);
  const control = screen.getByRole('switch', { name: '保存计划' }) as HTMLInputElement;
  fireEvent.click(control);
  expect(onChange).toHaveBeenLastCalledWith(true);

  rerender(<Switch label="保存计划" checked onChange={onChange} />);
  expect(control.checked).toBe(true);
  fireEvent.click(control);
  expect(onChange).toHaveBeenLastCalledWith(false);

  onChange.mockClear();
  rerender(<Switch label="保存计划" checked disabled onChange={onChange} />);
  expect(control.disabled).toBe(true);
  fireEvent.click(control);
  expect(onChange).not.toHaveBeenCalled();
});

it('多行输入保留中文和换行，禁用时不派发', () => {
  const onChange = vi.fn();
  const { rerender } = render(<Textarea label="行程备注" value="" placeholder="记下时间" onChange={onChange} />);
  const control = screen.getByRole('textbox', { name: '行程备注' }) as HTMLTextAreaElement;
  expect(control.placeholder).toBe('记下时间');
  fireEvent.change(control, { target: { value: '早上出发\n傍晚回家' } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenCalledWith('早上出发\n傍晚回家');

  onChange.mockClear();
  rerender(<Textarea label="行程备注" value="路线待确认" disabled onChange={onChange} />);
  expect(control.disabled).toBe(true);
  expect(control.value).toBe('路线待确认');
  fireEvent.change(control, { target: { value: '已确认' } });
  expect(onChange).not.toHaveBeenCalled();
});

it.each([
  { name: '单选组', Component: RadioGroup },
  { name: '分段控件', Component: SegmentedControl },
])('$name 以原生互斥选项交付字符串，禁用整组后不派发', ({ Component }) => {
  const onChange = vi.fn();
  const options = ['步行', '公共交通'];
  const { rerender } = render(<Component label="出行方式" value="步行" options={options} onChange={onChange} />);
  const group = screen.getByRole('radiogroup', { name: '出行方式' });
  const walking = within(group).getByRole('radio', { name: '步行' }) as HTMLInputElement;
  const transit = within(group).getByRole('radio', { name: '公共交通' }) as HTMLInputElement;
  expect(walking.checked).toBe(true);
  expect(walking.name).toBe(transit.name);
  fireEvent.click(transit);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenCalledWith('公共交通');

  onChange.mockClear();
  rerender(<Component label="出行方式" value="公共交通" options={options} disabled onChange={onChange} />);
  expect(transit.checked).toBe(true);
  expect(walking.matches(':disabled')).toBe(true);
  fireEvent.click(walking);
  expect(onChange).not.toHaveBeenCalled();
});

it('步进器以整数步长改变数值，到端点和禁用时停止派发', () => {
  const onChange = vi.fn();
  function Demo({ disabled }: { disabled?: boolean }) {
    const [value, setValue] = useState(2);
    return (
      <Stepper label="人数" min={1} max={3} value={value} disabled={disabled} onChange={(next) => {
        onChange(next);
        setValue(next);
      }} />
    );
  }

  const { rerender } = render(<Demo />);
  const group = screen.getByRole('group', { name: '人数' });
  const output = within(group).getByRole('status', { name: '人数' });
  const fewer = within(group).getByRole('button', { name: '减少人数' }) as HTMLButtonElement;
  const more = within(group).getByRole('button', { name: '增加人数' }) as HTMLButtonElement;

  expect(output.textContent).toBe('2');
  fireEvent.click(more);
  expect(output.textContent).toBe('3');
  expect(more.disabled).toBe(true);
  fireEvent.click(more);
  fireEvent.click(fewer);
  fireEvent.click(fewer);
  expect(output.textContent).toBe('1');
  expect(fewer.disabled).toBe(true);
  fireEvent.click(fewer);
  expect(onChange.mock.calls).toEqual([[3], [2], [1]]);

  onChange.mockClear();
  rerender(<Demo disabled />);
  expect(more.disabled).toBe(true);
  fireEvent.click(more);
  expect(onChange).not.toHaveBeenCalled();
});

it.each([RadioGroup, SegmentedControl])('单选记录的显示标签原样保留，选中后提交实际值', Component => {
  const onChange = vi.fn();
  render(<Component label="配送时间" value="30" options={[
    { label: '30 分钟送达', value: '30' }, { label: '60 分钟送达', value: '60' },
  ]} onChange={onChange} />);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: '30 分钟送达' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: '60 分钟送达' }));
  expect(onChange.mock.calls).toEqual([['60']]);
});
