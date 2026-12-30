// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AreaChart, BarChart, Diagram, DonutChart, GeoMap, LineChart, ScatterChart } from './charts';

afterEach(cleanup);

const series = { label: '测试用量', labels: ['初始', '复核', '合计'], values: [0, 25, 50], unit: '克' };

describe('图表外观选项', () => {
  it('横向柱图按数值决定长度，让读数和键盘焦点按类别行移动', () => {
    const { container, rerender } = render(<BarChart {...series} orientation="horizontal" tone="warning" />);
    const figure = screen.getByRole('figure', { name: series.label });
    const bars = () => Array.from(container.querySelectorAll('.iui-chart-bar'));
    const zero = container.querySelector('.iui-chart-point');
    const grid = container.querySelector('.iui-chart-gridline');
    expect(figure.getAttribute('data-orientation')).toBe('horizontal');
    expect(figure.getAttribute('data-tone')).toBe('warning');
    expect(bars().map((bar) => bar.getAttribute('width'))).toEqual(['190', '380']);
    expect(bars().every((bar) => bar.getAttribute('x') === '10')).toBe(true);
    expect(zero?.getAttribute('cx')).toBe('10');
    expect(zero?.getAttribute('cy')).toBe('27');
    expect(grid?.getAttribute('x1')).toBe(grid?.getAttribute('x2'));
    expect(Array.from(container.querySelectorAll('.iui-bar-categories span'), (label) => label.textContent)).toEqual(series.labels);

    const initial = screen.getByRole('button', { name: '初始，主序列 0 克' });
    const second = screen.getByRole('button', { name: '复核，主序列 25 克' });
    act(() => initial.focus());
    fireEvent.keyDown(initial, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    expect(bars()[0].hasAttribute('data-active')).toBe(true);
    expect(container.querySelector('.iui-chart-data [data-active] dd')?.textContent).toBe('25 克');

    rerender(<BarChart {...series} orientation="vertical" values={[0, 10, 40]} />);
    expect(document.activeElement).toBe(second);
    expect(figure.getAttribute('data-orientation')).toBeNull();
    expect(bars().map((bar) => bar.getAttribute('height'))).toEqual(['27.5', '110']);
    expect(container.querySelector('.iui-chart-data [data-active] dd')?.textContent).toBe('10 克');
  });

  it('短柱图首次展开只显示一份读数，切换显示选项保留用户开合', async () => {
    const { container, rerender } = render(<BarChart {...series} defaultOpen />);
    const details = container.querySelector('details')!;
    const summary = details.querySelector('summary')!;
    expect(details.open).toBe(true);
    expect(container.querySelector('.iui-chart-readout')).toBeNull();
    expect(details.querySelectorAll('dd')).toHaveLength(series.values.length);
    fireEvent.click(summary);
    await waitFor(() => expect(container.querySelector('.iui-chart-readout b')?.textContent).toBe('0 克'));

    rerender(<BarChart {...series} orientation="horizontal" defaultOpen={false} />);
    rerender(<BarChart {...series} orientation="horizontal" defaultOpen />);
    expect(container.querySelector('details')).toBe(details);
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    await waitFor(() => expect(container.querySelector('.iui-chart-readout')).toBeNull());
    rerender(<BarChart {...series} defaultOpen={false} />);
    expect(details.open).toBe(true);
  });

  it.each([LineChart, AreaChart])('隐藏常驻数据点后仍能查看当前趋势读数', (Trend) => {
    const { container, rerender } = render(<Trend {...series} showDots={false} strokeWidth={4} defaultOpen />);
    const figure = screen.getByRole('figure', { name: series.label }) as HTMLElement;
    expect(figure.style.getPropertyValue('--iui-chart-line-width')).toBe('4px');
    expect(container.querySelectorAll('.iui-chart-point')).toHaveLength(1);
    expect(container.querySelector('details')?.open).toBe(true);
    const first = screen.getByRole('button', { name: '初始，主序列 0 克' });
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'End' });
    expect(container.querySelector('.iui-line-readout b')?.textContent).toBe('50 克');
    expect(container.querySelectorAll('.iui-chart-point[data-active]')).toHaveLength(1);
    rerender(<Trend {...series} showDots strokeWidth={1} defaultOpen={false} />);
    expect(figure.style.getPropertyValue('--iui-chart-line-width')).toBe('1px');
    expect(container.querySelectorAll('.iui-chart-point')).toHaveLength(3);
    expect(container.querySelector('details')?.open).toBe(true);
  });

  it('散点大小覆盖全部点，改变坐标或尺寸时仍读取所选点', () => {
    const props = { label: '测量值', labels: ['甲', '乙'], xValues: [2, 5], yValues: [0, 3] };
    const { container, rerender } = render(<ScatterChart {...props} pointSize={8} defaultOpen tone="info" />);
    const radii = () => Array.from(container.querySelectorAll('.iui-scatter-point'), (point) => point.getAttribute('r'));
    expect(radii()).toEqual(['8', '8']);
    expect(container.querySelector('details')?.open).toBe(true);
    const plot = screen.getByRole('button', { name: '浏览数据点' });
    fireEvent.keyDown(plot, { key: 'End' });
    rerender(<ScatterChart {...props} xValues={[3, 6]} pointSize={3} defaultOpen={false} />);
    expect(radii()).toEqual(['3', '3']);
    expect(container.querySelector('.iui-scatter-readout strong')?.textContent).toBe('乙');
    expect(container.querySelector('.iui-scatter-readout b')?.textContent).toBe('6');
    expect(container.querySelector('details')?.open).toBe(true);
  });

  it('环图独立开关合计和比重，保留分类原值和切分比例', () => {
    const { container, rerender } = render(<DonutChart {...series} showTotal={false} showPercentage={false} />);
    const amounts = () => Array.from(container.querySelectorAll('dd'), (item) => item.textContent);
    const segments = () => Array.from(container.querySelectorAll('.iui-donut-segment'), (mark) => mark.getAttribute('stroke-dasharray'));
    expect(container.querySelector('.iui-donut-summary')).toBeNull();
    expect(amounts()).toEqual(['0 克', '25 克', '50 克']);
    const originalSegments = segments();
    rerender(<DonutChart {...series} showTotal showPercentage={false} />);
    expect(container.querySelector('.iui-donut-summary strong')?.textContent).toBe('75 克');
    expect(amounts()).toEqual(['0 克', '25 克', '50 克']);
    rerender(<DonutChart {...series} showTotal={false} showPercentage />);
    expect(container.querySelector('.iui-donut-summary')).toBeNull();
    expect(amounts()).toEqual(['0 克0%', '25 克33.33%', '50 克66.67%']);
    expect(segments()).toEqual(originalSegments);
  });

  it('地图可以收起坐标，保留地点和可展开的原始读数', async () => {
    const props = { label: '观测站', labels: ['起点', '终点'], latitudes: [1, 2], longitudes: [3, 4] };
    const { container, rerender } = render(<GeoMap {...props} showCoordinates={false} tone="danger" />);
    await waitFor(() => expect(container.querySelector('.iui-geo-land')).toBeTruthy());
    const names = container.querySelector('.iui-geo > .iui-geo-data');
    expect(Array.from(names?.querySelectorAll('li') ?? [], (item) => item.textContent)).toEqual(props.labels);
    const details = container.querySelector('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(details.querySelector('summary')!);
    expect(details.open).toBe(true);
    expect(Array.from(details.querySelectorAll('small'), (item) => item.textContent)).toEqual(['纬度 1°，经度 3°', '纬度 2°，经度 4°']);
    rerender(<GeoMap {...props} showCoordinates />);
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('.iui-geo-data small')?.textContent).toBe('纬度 1°，经度 3°');
  });

  it('流程图修改间距和节点圆角时保留连线及用户的开合状态', async () => {
    const props = { label: '出货流程', levels: [['准备'], ['核对']], edges: [['准备', '核对']] };
    const { container, rerender } = render(<Diagram {...props} defaultOpen gap="none" radius="none" tone="success" />);
    const details = container.querySelector('details')!;
    const node = container.querySelector('.iui-diagram-node');
    expect(container.querySelector('.iui-diagram')?.getAttribute('data-gap')).toBe('none');
    expect(node?.getAttribute('data-radius')).toBe('none');
    expect(details.open).toBe(true);
    expect(container.querySelectorAll('.iui-diagram-edge')).toHaveLength(1);
    const connection = screen.getByRole('button', { name: '在图中标记 准备 → 核对' });
    fireEvent.click(connection);
    expect(container.querySelector('.iui-diagram-edge[data-active]')).toBeTruthy();
    fireEvent.click(details.querySelector('summary')!);
    await waitFor(() => expect(container.querySelector('.iui-diagram-edge[data-active]')).toBeNull());
    rerender(<Diagram {...props} defaultOpen gap="xl" radius="xl" tone="warning" />);
    expect(container.querySelector('.iui-diagram')?.getAttribute('data-gap')).toBe('xl');
    expect(node?.getAttribute('data-radius')).toBe('xl');
    expect(details.open).toBe(false);
    expect(container.querySelectorAll('.iui-diagram-edge')).toHaveLength(1);
  });
});
