// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Combobox, MultiSelect, NumberInput, RangeSlider, Tabs } from './advanced-controls';
import { Button, Checkbox, Input, Select, Slider } from './controls';
import { DatePicker } from './DatePicker';
import { RadioGroup, SegmentedControl, Stepper, Switch, Textarea } from './form-controls';

afterEach(cleanup);

it('输入模式提示保持文本输入语义，修改和清除说明时维持同一个输入控件', () => {
  const onChange = vi.fn();
  const onNotesChange = vi.fn();
  const form = (description: string) => <>
    <Input label="邮编" value="" description={description} inputMode="numeric" radius="none" onChange={onChange} />
    <Textarea label="联系人" value="" description="可另起一行" inputMode="email" radius="xl" onChange={onNotesChange} />
  </>;
  const { rerender } = render(form('保留开头的零'));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '邮编', description: '保留开头的零' });
  const notes = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '联系人', description: '可另起一行' });
  expect(input.type).toBe('text');
  expect(input.inputMode).toBe('numeric');
  expect(input.classList.contains('iui-input')).toBe(true);
  expect(input.dataset.radius).toBe('none');
  expect(notes.inputMode).toBe('email');
  expect(notes.dataset.radius).toBe('xl');
  fireEvent.change(input, { target: { value: '00102' } });
  fireEvent.change(notes, { target: { value: '姓名\ntest@example.com' } });
  expect(onChange.mock.calls).toEqual([['00102']]);
  expect(onNotesChange.mock.calls).toEqual([['姓名\ntest@example.com']]);

  rerender(form(''));
  expect(screen.getByRole('textbox', { name: '邮编' })).toBe(input);
  expect(input.hasAttribute('aria-describedby')).toBe(false);
  expect(screen.queryByText('保留开头的零')).toBeNull();
});

it('基础控件将说明与名称分开，选择和步进保持原有事件值', () => {
  const onChange = vi.fn();
  render(<>
    <Checkbox label="确认" checked={false} description="已阅读计划" onChange={onChange} />
    <Switch label="提醒" checked={false} description="每天发送一次" onChange={onChange} />
    <RadioGroup label="口味" value="甜" options={['甜', '酸']} description="请选择主风味" onChange={onChange} />
    <SegmentedControl label="视图" value="图" options={['图', '表']} description="切换显示方式" onChange={onChange} />
    <Stepper label="份数" value={2} min={1} max={5} description="每次加减一份" radius="xl" onChange={onChange} />
    <Slider label="水温" value={92} min={80} max={100} tone="warning" description="按摄氏度调节" onChange={onChange} />
  </>);
  const checkbox = screen.getByRole('checkbox', { name: '确认', description: '已阅读计划' });
  const toggle = screen.getByRole('switch', { name: '提醒', description: '每天发送一次' });
  const radios = screen.getByRole('radiogroup', { name: '口味', description: '请选择主风味' });
  const segments = screen.getByRole('radiogroup', { name: '视图', description: '切换显示方式' });
  const stepper = screen.getByRole('group', { name: '份数', description: '每次加减一份' });
  const slider = screen.getByRole('slider', { name: '水温', description: '按摄氏度调节' });
  expect(stepper.querySelector('.iui-stepper-control')?.getAttribute('data-radius')).toBe('xl');
  expect(slider.closest('.iui-slider')?.getAttribute('data-tone')).toBe('warning');

  fireEvent.click(checkbox);
  fireEvent.click(toggle);
  fireEvent.click(within(radios).getByRole('radio', { name: '酸' }));
  fireEvent.click(within(segments).getByRole('radio', { name: '表' }));
  fireEvent.click(within(stepper).getByRole('button', { name: '增加份数' }));
  expect(onChange.mock.calls).toEqual([[true], [true], ['酸'], ['表'], [3]]);
});

it('带图层的字段保留触发器名称，并将圆角放在真正的输入外壳上', () => {
  const onChange = vi.fn();
  render(<>
    <Select label="研磨" value="粗" options={['细', '粗']} description="按器具选择" radius="lg" onChange={onChange} />
    <DatePicker label="日期" value="2026-12-26" description="请输入当地日期" radius="none" onChange={onChange} />
    <NumberInput label="粉量" value={15} min={1} max={30} description="精确称量" radius="xl" onChange={onChange} />
    <Combobox label="产区" value="云南" options={['云南', '南投']} description="可输入关键字" radius="sm" onChange={onChange} />
    <MultiSelect label="香气" value={['花香']} options={['花香', '果香']} description="可选多项" radius="md" onChange={onChange} />
  </>);
  const select = screen.getByRole('combobox', { name: '研磨', description: '按器具选择' });
  const date = screen.getByRole('button', { name: /日期.*2026-12-26/, description: '请输入当地日期' });
  const amount = screen.getByRole('spinbutton', { name: '粉量', description: '精确称量' });
  const region = screen.getByRole('combobox', { name: '产区', description: '可输入关键字' });
  const aroma = screen.getByRole('combobox', { name: '香气', description: /可选多项.*已选 1 项/ });
  expect(select.dataset.radius).toBe('lg');
  expect(date.dataset.radius).toBe('none');
  expect(amount.closest('.iui-number-group')?.getAttribute('data-radius')).toBe('xl');
  expect(region.closest('.iui-combobox-group')?.getAttribute('data-radius')).toBe('sm');
  expect(aroma.closest('.iui-combobox-group')?.getAttribute('data-radius')).toBe('md');
});

it('区间的两个端点共享同一条说明，极值回退到数字输入仍可读说明', () => {
  const onChange = vi.fn();
  render(<>
    <RangeSlider label="温度" min={80} max={100} value={[90, 95]} tone="success" description="用于冲煮" onChange={onChange} />
    <RangeSlider label="大数" min={-1e308} max={1e308} value={[0, 1]} description="键入精确值" onChange={onChange} />
  </>);
  const minimum = screen.getByRole('slider', { name: '温度下限', description: '用于冲煮' });
  expect(screen.getByRole('slider', { name: '温度上限', description: '用于冲煮' })).toBeDefined();
  expect(minimum.closest('.iui-range-control')?.getAttribute('data-tone')).toBe('success');
  fireEvent.keyDown(minimum, { key: 'ArrowRight' });
  expect(onChange.mock.calls).toEqual([[[91, 95]]]);
  expect(screen.getByRole('spinbutton', { name: '大数下限', description: '键入精确值' })).toBeDefined();
  expect(screen.getByRole('spinbutton', { name: '大数上限', description: '键入精确值' })).toBeDefined();
  expect(screen.getAllByText('键入精确值')).toHaveLength(1);
});

it('标签组支持通栏与说明，按钮保留对色调、圆角和变体的独立配置', () => {
  const onChange = vi.fn();
  const onClick = vi.fn();
  render(<>
    <Tabs label="分析" value="明细" options={['明细', '趋势']} description="选择查看维度" fullWidth onChange={onChange}>
      <p key="detail">费用明细</p><p key="trend">费用趋势</p>
    </Tabs>
    <Button label="删除" variant="secondary" tone="danger" radius="none" onClick={onClick} />
  </>);
  const tabs = screen.getByRole('tablist', { name: '分析', description: '选择查看维度' });
  expect(tabs.closest('.iui-tabs')?.getAttribute('data-full-width')).toBe('true');
  fireEvent.click(within(tabs).getByRole('tab', { name: '趋势' }));
  expect(onChange.mock.calls).toEqual([['趋势']]);
  const button = screen.getByRole('button', { name: '删除' });
  expect(button.dataset).toMatchObject({ tone: 'danger', radius: 'none', variant: 'secondary' });
  fireEvent.click(button);
  expect(onClick.mock.calls).toEqual([[]]);
});
