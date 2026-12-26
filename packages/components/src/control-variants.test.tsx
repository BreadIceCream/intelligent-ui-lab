// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button, Checkbox, Input, RadioGroup, SegmentedControl, Select, Slider, Stepper, Switch, Textarea } from './index';

afterEach(cleanup);

it('应用滑块的实际步长并继续交付数字，禁用时保持静默', () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <Slider label="进度" min={0} max={2} value={0.5} size="lg" tone="accent" step={0.25} onChange={onChange} />,
  );
  const slider = screen.getByRole<HTMLInputElement>('slider', { name: '进度' });

  expect(slider.closest('.iui-slider')?.getAttribute('data-size')).toBe('lg');
  expect(slider.closest('.iui-slider')?.getAttribute('data-tone')).toBe('accent');
  expect(slider.step).toBe('0.25');
  slider.stepUp();
  expect(slider.valueAsNumber).toBe(0.75);

  fireEvent.change(slider, { target: { value: '1.25' } });
  expect(onChange.mock.calls).toEqual([[1.25]]);
  rerender(
    <Slider label="进度" min={0} max={2} value={1.25} size="lg" tone="accent" step={0.25} disabled onChange={onChange} />,
  );
  fireEvent.change(slider, { target: { value: '1.5' } });
  expect(slider.disabled).toBe(true);
  expect(onChange.mock.calls).toEqual([[1.25]]);
});

it('按钮覆盖项使用装饰性注册图标并保留无载荷回调', () => {
  const onClick = vi.fn();
  const { rerender } = render(
    <Button label="确定" size="lg" variant="ghost" icon="check" fullWidth onClick={onClick} />,
  );
  const button = screen.getByRole<HTMLButtonElement>('button', { name: '确定' });

  expect(button.getAttribute('data-size')).toBe('lg');
  expect(button.getAttribute('data-variant')).toBe('ghost');
  expect(button.getAttribute('data-full-width')).toBe('true');
  expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(button);
  expect(onClick.mock.calls).toEqual([[]]);

  rerender(<Button label="确定" size="lg" variant="secondary" icon="check" disabled onClick={onClick} />);
  expect(button.getAttribute('data-variant')).toBe('secondary');
  fireEvent.click(button);
  expect(onClick.mock.calls).toEqual([[]]);
});

it('尺寸兼容文本、原生勾选及步进操作，多行输入使用指定行数', () => {
  const onChange = vi.fn();
  render(
    <>
      <Input label="名称" value="" size="sm" onChange={onChange} />
      <Textarea label="介绍" value="" size="lg" rows={8} onChange={onChange} />
      <Checkbox label="加糖" checked={false} size="lg" onChange={onChange} />
      <Switch label="提醒" checked={false} size="sm" onChange={onChange} />
      <Stepper label="杯数" min={0} max={4} value={1} size="lg" onChange={onChange} />
    </>,
  );
  const input = screen.getByRole('textbox', { name: '名称' });
  const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '介绍' });
  const checkbox = screen.getByRole('checkbox', { name: '加糖' });
  const toggle = screen.getByRole('switch', { name: '提醒' });
  const stepper = screen.getByRole('group', { name: '杯数' });

  expect(input.closest('.iui-field')?.getAttribute('data-size')).toBe('sm');
  expect(textarea.closest('.iui-field')?.getAttribute('data-size')).toBe('lg');
  expect(textarea.rows).toBe(8);
  expect(checkbox.closest('label')?.getAttribute('data-size')).toBe('lg');
  expect(toggle.closest('label')?.getAttribute('data-size')).toBe('sm');
  expect(stepper.getAttribute('data-size')).toBe('lg');
  fireEvent.change(input, { target: { value: '茶' } });
  fireEvent.change(textarea, { target: { value: '晴\n阴' } });
  fireEvent.click(checkbox);
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: '增加杯数' }));
  expect(onChange.mock.calls).toEqual([['茶'], ['晴\n阴'], [true], [true], [2]]);
});

it('横向单选和通栏分段控件仍使用有名称的原生单选项', () => {
  const onChange = vi.fn();
  render(
    <>
      <RadioGroup label="方式" value="堂食" options={['堂食', '打包']} orientation="horizontal" size="sm" onChange={onChange} />
      <SegmentedControl label="杯型" value="直筒" options={['直筒', '方杯']} fullWidth size="lg" onChange={onChange} />
    </>,
  );
  const radio = screen.getByRole('radiogroup', { name: '方式' });
  const segmented = screen.getByRole('radiogroup', { name: '杯型' });

  expect(radio.getAttribute('aria-orientation')).toBe('horizontal');
  expect(radio.getAttribute('data-size')).toBe('sm');
  expect(segmented.getAttribute('data-full-width')).toBe('true');
  expect(segmented.getAttribute('data-size')).toBe('lg');
  fireEvent.click(screen.getByRole('radio', { name: '打包' }));
  fireEvent.click(screen.getByRole('radio', { name: '方杯' }));
  expect(onChange.mock.calls).toEqual([['打包'], ['方杯']]);
});

it('选择器触发器与浮层共享尺寸，确认后仍交付字符串', () => {
  const onChange = vi.fn();
  render(<Select label="研磨度" value="中" options={['细', '中', '粗']} size="lg" onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: '研磨度' });

  expect(trigger.closest('.iui-field')?.getAttribute('data-size')).toBe('lg');
  fireEvent.click(trigger);
  expect(screen.getByRole('listbox').getAttribute('data-size')).toBe('lg');
  fireEvent.keyDown(trigger, { key: 'End' });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  expect(onChange.mock.calls).toEqual([['粗']]);
  expect(screen.queryByRole('listbox')).toBeNull();
});
