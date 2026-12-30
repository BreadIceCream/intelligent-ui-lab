// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AreaChart, BarChart, ScatterChart } from './charts';

afterEach(cleanup);

const sample = {
  label: '实验结果', labels: ['第一组', '第二组', '第三组'],
  xValues: [0, 10, 20], yValues: [0, 5, 10], xLabel: '温差', yLabel: '分数',
};

function activePoint(container: HTMLElement) {
  const readout = container.querySelector('.iui-scatter-readout');
  return {
    label: readout?.querySelector('strong')?.textContent,
    values: Array.from(readout?.querySelectorAll('b') ?? [], (element) => element.textContent),
  };
}

describe('图表浏览', () => {
  it('散点图使用一个键盘焦点，读数和原始明细会随数据筛选更新', () => {
    const { container, rerender } = render(<ScatterChart {...sample} />);
    const plot = screen.getByRole('button', { name: '浏览数据点' });
    const details = container.querySelector('details')!;
    const summary = details.querySelector('summary')!;
    expect(activePoint(container)).toEqual({ label: '第一组', values: ['0', '0'] });
    expect(details.open).toBe(false);
    expect(summary.querySelector('.iui-chart-count')?.textContent).toBe('3');
    expect(screen.getAllByRole('button')).toEqual([plot]);

    act(() => plot.focus());
    fireEvent.keyDown(plot, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(plot);
    expect(activePoint(container)).toEqual({ label: '第二组', values: ['10', '5'] });
    fireEvent.keyDown(plot, { key: 'End' });
    expect(activePoint(container)).toEqual({ label: '第三组', values: ['20', '10'] });

    fireEvent.click(summary);
    expect(details.open).toBe(true);
    rerender(<ScatterChart {...sample} labels={['第三组', '第一组']} xValues={[22, 1]} yValues={[15, 2]} />);
    expect(activePoint(container)).toEqual({ label: '第三组', values: ['22', '15'] });
    expect(summary.querySelector('.iui-chart-count')?.textContent).toBe('2');
    expect(Array.from(details.querySelectorAll('dt'), (item) => item.textContent)).toEqual(['第三组', '第一组']);
    expect(Array.from(details.querySelectorAll('dd'), (item) => item.textContent)).toEqual(['温差 22', '分数 15', '温差 1', '分数 2']);
    expect(details.open).toBe(true);

    rerender(<ScatterChart {...sample} labels={['第一组']} xValues={[1]} yValues={[2]} />);
    expect(activePoint(container)).toEqual({ label: '第一组', values: ['1', '2'] });
    rerender(<ScatterChart {...sample} />);
    expect(activePoint(container)).toEqual({ label: '第一组', values: ['0', '0'] });
    fireEvent.keyDown(plot, { key: 'End' });
    fireEvent.keyDown(plot, { key: 'Escape' });
    expect(activePoint(container)).toEqual({ label: '第一组', values: ['0', '0'] });
    rerender(<ScatterChart {...sample} labels={[]} xValues={[]} yValues={[]} />);
    expect(screen.getByText('暂无数据')).toBeTruthy();
    expect(container.querySelector('details, svg, button')).toBeNull();
  });

  it('散点图按缩放后的坐标响应指针并允许点击固定读数', () => {
    const { container } = render(<ScatterChart {...sample} />);
    const plot = screen.getByRole('button', { name: '浏览数据点' });
    vi.spyOn(plot.querySelector('svg')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 200, 110));

    fireEvent.pointerMove(plot, { pointerType: 'mouse', clientX: 200, clientY: 95 });
    expect(activePoint(container)).toEqual({ label: '第二组', values: ['10', '5'] });
    fireEvent.pointerLeave(plot);
    expect(activePoint(container).label).toBe('第一组');
    fireEvent.pointerMove(plot, { pointerType: 'touch', clientX: 295, clientY: 45 });
    expect(activePoint(container).label).toBe('第一组');
    fireEvent.click(plot, { detail: 1, clientX: 295, clientY: 45 });
    fireEvent.pointerLeave(plot);
    expect(activePoint(container)).toEqual({ label: '第三组', values: ['20', '10'] });
    expect(plot.querySelector('.iui-scatter-point[data-active]')?.getAttribute('cx')).toBe('390');
    fireEvent.click(plot, { detail: 0 });
    expect(activePoint(container).label).toBe('第一组');
  });

  it('短柱图在原明细中标记点位，悬停或聚焦不插入重复读数行', () => {
    const { container } = render(<BarChart label="费用" labels={['甲', '乙']} values={[0, 9]} unit="元" />);
    const selectedRow = () => container.querySelector('.iui-chart-data > [data-active] dt')?.textContent;
    const first = screen.getByRole('button', { name: '甲，主序列 0 元' });
    fireEvent.pointerEnter(first, { pointerType: 'mouse' });
    expect(container.querySelector('.iui-chart-readout')).toBeNull();
    expect(selectedRow()).toBe('甲');
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(container.querySelector('.iui-chart-readout')).toBeNull();
    expect(selectedRow()).toBe('乙');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(selectedRow()).toBeUndefined();
  });

  it('短柱图显示全部读数，趋势图收起完整数据但保留当前读数', () => {
    const props = { label: '费用', labels: ['甲', '乙'], values: [0, 9], unit: '元' };
    const { container, rerender } = render(<BarChart {...props} />);
    expect(container.querySelector('details')).toBeNull();
    expect(screen.getByRole('button', { name: '乙，主序列 9 元' })).toBeTruthy();
    expect(Array.from(container.querySelectorAll('dd'), (item) => item.textContent)).toEqual(['0 元', '9 元']);

    rerender(<AreaChart {...props} />);
    expect(container.querySelector('details')?.open).toBe(false);
    expect(container.querySelector('.iui-chart-readout b')?.textContent).toBe('0 元');
    expect(container.querySelector('.iui-chart-count')?.textContent).toBe('2');
  });
});
