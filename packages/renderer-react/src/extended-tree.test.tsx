// @vitest-environment jsdom

import { componentTypes, type UIEvent, type UINode } from '@iui/protocol';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { primitives } from '../../../fixtures/primitives';
import trip from '../../../fixtures/trip.json';
import { prepareTree, TreeRenderer } from './index';

afterEach(cleanup);

function prepareValidTree(input: unknown): UINode {
  const result = prepareTree(input);
  if (!result.ok) throw new Error(`${result.error.path}: ${result.error.message}`);
  return result.tree;
}

function controlsTree(disabled = false): UINode {
  return prepareValidTree({
    id: 'controls', type: 'Card', props: {}, children: [
      {
        id: 'notice', type: 'Switch',
        props: { label: '接收提醒', checked: false, disabled, onChange: 'event_notice' },
      },
      {
        id: 'notes', type: 'Textarea',
        props: { label: '备注', value: '午餐', placeholder: '输入备注', disabled, onChange: 'event_notes' },
      },
      {
        id: 'departure', type: 'RadioGroup',
        props: { label: '出发时段', value: '上午', options: ['上午', '下午'], disabled, onChange: 'event_departure' },
      },
      {
        id: 'pace', type: 'SegmentedControl',
        props: { label: '行程节奏', value: '休闲', options: ['休闲', '快走'], disabled, onChange: 'event_pace' },
      },
      {
        id: 'groups', type: 'Stepper',
        props: { label: '小组数', value: 2, min: 1, max: 3, disabled, onChange: 'event_groups' },
      },
    ],
  });
}

describe('Extended tree rendering', () => {
  it.each(componentTypes)('renders the standalone %s fixture through the public entry point', (type) => {
    const tree = prepareValidTree(primitives[type]);
    const { container } = render(<TreeRenderer tree={tree} onEvent={vi.fn()} />);
    expect(tree.type).toBe(type);
    expect(container.firstElementChild).not.toBeNull();
  });

  it('renders nested structure and local media with their configured semantics', () => {
    const tree = prepareValidTree({
      id: 'card', type: 'Card', props: { padding: 'md', gap: 'sm' }, children: [
        {
          id: 'details', type: 'Disclosure', props: { label: '出发准备', defaultOpen: true }, children: [
            {
              id: 'steps', type: 'List', props: { ordered: true }, children: [
                { id: 'pack', type: 'Text', props: { content: '携带水壶' } },
                { id: 'meet', type: 'Text', props: { content: '到达集合点' } },
              ],
            },
          ],
        },
        { id: 'photo', type: 'Image', props: { asset: 'alpine', alt: '群山', aspectRatio: '4:3', fit: 'contain' } },
        { id: 'symbol', type: 'Icon', props: { name: 'mountain', label: '徒步' } },
        { id: 'guide', type: 'Avatar', props: { name: '领队艾琳' } },
        { id: 'status', type: 'Badge', props: { content: '已确认', tone: 'success' } },
      ],
    });
    const onEvent = vi.fn();
    const { container } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);

    expect(container.firstElementChild?.getAttribute('data-padding')).toBe('md');
    expect(container.firstElementChild?.getAttribute('data-gap')).toBe('sm');
    const summary = screen.getByText('出发准备');
    expect(summary.closest('details')?.open).toBe(true);
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['携带水壶', '到达集合点']);
    const image = screen.getByRole('img', { name: '群山' });
    expect(image.getAttribute('src')).toBeTruthy();
    expect(image.getAttribute('data-aspect-ratio')).toBe('4:3');
    expect(image.getAttribute('data-fit')).toBe('contain');
    expect(screen.getByRole('img', { name: '徒步' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '领队艾琳' })).toBeTruthy();
    expect(screen.getByText('已确认').getAttribute('data-tone')).toBe('success');
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('renders code as text and exposes tables and chart values', () => {
    const tree = prepareValidTree({
      id: 'data', type: 'Box', props: {}, children: [
        { id: 'code', type: 'CodeBlock', props: { code: '<mark>路线</mark>', language: 'html' } },
        { id: 'table', type: 'Table', props: { caption: '天气', columns: ['日期', '状况'], rows: [['周六', '晴']] } },
        { id: 'bars', type: 'BarChart', props: { label: '报名人数', labels: ['周六', '周日'], values: [4, 7], unit: '人' } },
        { id: 'line', type: 'LineChart', props: { label: '路线里程', labels: ['起点', '山顶'], values: [0, 6], unit: '公里' } },
      ],
    });
    const { container } = render(<TreeRenderer tree={tree} onEvent={vi.fn()} />);

    expect(screen.getByText('<mark>路线</mark>').tagName).toBe('CODE');
    expect(container.querySelector('mark')).toBeNull();
    const table = within(screen.getByRole('table', { name: '天气' }));
    expect(table.getByRole('columnheader', { name: '日期' })).toBeTruthy();
    expect(table.getByRole('cell', { name: '晴' })).toBeTruthy();
    const barChart = screen.getByRole('figure', { name: '报名人数' });
    expect(barChart.getAttribute('data-kind')).toBe('bar');
    const bars = within(barChart);
    expect(bars.getByText('周日')).toBeTruthy();
    expect(bars.getByText('7', { selector: 'dd' }).textContent).toBe('7 人');
    const lineChart = screen.getByRole('figure', { name: '路线里程' });
    expect(lineChart.getAttribute('data-kind')).toBe('line');
    const line = within(lineChart);
    // 同一标签也出现在横轴与当前读数中。展开明细后逐个核对标签、读数与对应单位。
    expect(line.getByRole('button', { name: '起点，主序列 0 公里' })).toBeTruthy();
    fireEvent.click(line.getByText('查看数据'));
    expect(line.getByText('起点', { selector: 'dt' }).nextElementSibling?.textContent).toBe('0 公里');
    expect(line.getByText('0', { selector: 'dd' }).textContent).toBe('0 公里');
  });

  it('forwards the exact typed events from the five newer input controls', () => {
    const onEvent = vi.fn<(event: UIEvent) => void>();
    render(<TreeRenderer tree={controlsTree()} onEvent={onEvent} />);

    fireEvent.click(screen.getByRole('switch', { name: '接收提醒' }));
    const notes = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '备注' });
    expect(notes.tagName).toBe('TEXTAREA');
    expect(notes.placeholder).toBe('输入备注');
    fireEvent.change(notes, { target: { value: '带水\n午餐自备' } });
    const departure = within(screen.getByRole('radiogroup', { name: '出发时段' }));
    fireEvent.click(departure.getByRole('radio', { name: '下午' }));
    const pace = within(screen.getByRole('radiogroup', { name: '行程节奏' }));
    fireEvent.click(pace.getByRole('radio', { name: '快走' }));
    fireEvent.click(screen.getByRole('button', { name: '增加小组数' }));

    expect(onEvent.mock.calls).toEqual([
      [{ type: 'check', nodeId: 'notice', eventId: 'event_notice', value: true }],
      [{ type: 'input', nodeId: 'notes', eventId: 'event_notes', value: '带水\n午餐自备' }],
      [{ type: 'select', nodeId: 'departure', eventId: 'event_departure', value: '下午' }],
      [{ type: 'select', nodeId: 'pace', eventId: 'event_pace', value: '快走' }],
      [{ type: 'change', nodeId: 'groups', eventId: 'event_groups', value: 3 }],
    ]);
  });

  it('blocks events from the five newer controls when disabled', () => {
    const onEvent = vi.fn<(event: UIEvent) => void>();
    render(<TreeRenderer tree={controlsTree(true)} onEvent={onEvent} />);

    const notice = screen.getByRole<HTMLInputElement>('switch', { name: '接收提醒' });
    const notes = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '备注' });
    const departAfternoon = screen.getByRole<HTMLInputElement>('radio', { name: '下午' });
    const fastPace = screen.getByRole<HTMLInputElement>('radio', { name: '快走' });
    const moreGroups = screen.getByRole<HTMLButtonElement>('button', { name: '增加小组数' });
    expect(notice.matches(':disabled')).toBe(true);
    expect(notes.matches(':disabled')).toBe(true);
    expect(departAfternoon.matches(':disabled')).toBe(true);
    expect(fastPace.matches(':disabled')).toBe(true);
    expect(moreGroups.matches(':disabled')).toBe(true);

    fireEvent.click(notice);
    fireEvent.change(notes, { target: { value: '修改备注' } });
    fireEvent.click(departAfternoon);
    fireEvent.click(fastPace);
    fireEvent.click(moreGroups);
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('recalculates the trip total and breakdown from the controlled Stepper and stops at both ends', () => {
    const tree = prepareValidTree(trip);
    if (tree.type !== 'Box') throw new Error('预期出行树以 Box 为根');
    const onEvent = vi.fn<(event: UIEvent) => void>();
    const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);
    const applyTravelers = (value: number) => {
      const revised = {
        ...tree,
        children: tree.children.map((node) => node.type === 'Stepper' && node.id === 'travelers'
          ? { ...node, props: { ...node.props, value } }
          : node),
      };
      rerender(<TreeRenderer tree={revised} onEvent={onEvent} />);
    };
    const readout = (label: string) => screen.getByText(label).parentElement?.querySelector('.iui-value');
    const more = screen.getByRole<HTMLButtonElement>('button', { name: '增加出行人数' });
    const less = screen.getByRole<HTMLButtonElement>('button', { name: '减少出行人数' });
    expect(readout('预计总费用')?.textContent).toBe('336 元');
    expect(readout('午餐')?.textContent).toBe('76 元');

    fireEvent.click(more);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      type: 'change', nodeId: 'travelers', eventId: 'update_travelers', value: 3,
    });
    applyTravelers(3);
    expect(readout('预计总费用')?.textContent).toBe('504 元');
    expect(readout('往返车费')?.textContent).toBe('240 元');
    expect(readout('午餐')?.textContent).toBe('114 元');
    expect(readout('景区门票')?.textContent).toBe('150 元');

    applyTravelers(1);
    expect(readout('预计总费用')?.textContent).toBe('168 元');
    expect(less.disabled).toBe(true);
    fireEvent.click(less);
    applyTravelers(8);
    expect(readout('预计总费用')?.textContent).toBe('1,344 元');
    expect(more.disabled).toBe(true);
    fireEvent.click(more);
    expect(onEvent).toHaveBeenCalledTimes(1);
  });
});
