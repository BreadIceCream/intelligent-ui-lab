// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatePicker } from './DatePicker';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DatePicker', () => {
  it('跨月移动焦点并确认闰日，只提交一次 ISO 日期', () => {
    const onChange = vi.fn();
    function Example() {
      const [value, setValue] = useState('2028-01-31');
      return <DatePicker label="计划日期" value={value} onChange={date => {
        onChange(date);
        setValue(date);
      }} />;
    }
    render(<Example />);
    const trigger = screen.getByRole('button', { name: '计划日期 2028-01-31' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const selected = screen.getByRole('button', { name: '2028年1月31日' });
    expect(document.activeElement).toBe(selected);
    expect(selected.parentElement?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(selected, { key: 'PageDown' });
    const leapDay = screen.getByRole('button', { name: '2028年2月29日' });
    expect(document.activeElement).toBe(leapDay);
    expect(leapDay.parentElement?.getAttribute('aria-selected')).toBe('false');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(leapDay, { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([['2028-02-29']]);
    expect(trigger.textContent).toBe('2028-02-29');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '2028年2月29日' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('切换月份并跳过范围外日期，禁用控件会关闭弹层', () => {
    const onChange = vi.fn();
    const props = { label: '计划日期', value: '2026-12-31', min: '2026-12-30', max: '2027-01-03', onChange };
    const { rerender } = render(<DatePicker {...props} />);
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: /^计划日期/ });
    fireEvent.click(trigger);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '上个月' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '下个月' }));

    const upperBound = screen.getByRole('button', { name: '2027年1月3日' });
    expect(document.activeElement).toBe(upperBound);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '下个月' }).disabled).toBe(true);
    const invalidDay = screen.getByRole<HTMLButtonElement>('button', { name: '2027年1月4日' });
    expect(invalidDay.disabled).toBe(true);
    fireEvent.click(invalidDay);
    fireEvent.keyDown(upperBound, { key: 'End' });
    expect(document.activeElement).toBe(upperBound);
    expect(onChange).not.toHaveBeenCalled();

    rerender(<DatePicker {...props} disabled />);
    expect(trigger.disabled).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    rerender(<DatePicker {...props} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    { value: '0001-01-01', key: 'ArrowLeft', nextKey: 'ArrowRight', next: '0001-01-02', name: '1年1月1日' },
    { value: '9999-12-31', key: 'ArrowRight', nextKey: 'ArrowLeft', next: '9999-12-30', name: '9999年12月31日' },
  ])('保留 $value 边界和四位年份', ({ value, key, nextKey, next, name }) => {
    const onChange = vi.fn();
    render(<DatePicker label="日期" value={value} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: `日期 ${value}` }));
    const edge = screen.getByRole('button', { name });
    fireEvent.keyDown(edge, { key });
    expect(document.activeElement).toBe(edge);
    fireEvent.keyDown(edge, { key: nextKey });
    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(onChange.mock.calls).toEqual([[next]]);
  });

  it('Escape 恢复触发器焦点，移出焦点时关闭且不提交', () => {
    const onChange = vi.fn();
    render(<>
      <DatePicker label="日期" value="2026-12-26" onChange={onChange} />
      <button type="button">后续操作</button>
    </>);
    const trigger = screen.getByRole('button', { name: /^日期/ });
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('button', { name: '2026年12月26日' }), { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    const next = screen.getByRole('button', { name: '后续操作' });
    act(() => next.focus());
    expect(document.activeElement).toBe(next);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('靠近视口底部和右缘时限制弹层位置并向上展开', () => {
    render(<DatePicker label="日期" value="2026-12-26" onChange={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: /^日期/ });
    const top = window.innerHeight - 52;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(window.innerWidth - 180, top, 176, 44));
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(292);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(292);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(294);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(288);
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.dataset.side).toBe('top');
    expect(dialog.style.left).toBe(`${window.innerWidth - 288 - 8}px`);
    expect(dialog.style.top).toBe(`${top - 8 - 294}px`);
  });
});
