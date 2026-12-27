// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Diagram, DonutChart, GeoMap, LineChart } from './charts';

afterEach(cleanup);

describe('图形数据', () => {
  it('通过鼠标悬停、箭头键和跳转键查看同一数据点的双系列读数', () => {
    const { container } = render(
      <LineChart
        label="实验"
        labels={['第一批', '第二批', '第三批']}
        values={[41, 47, 53]}
        unit="%"
        seriesName="基线"
        compareName="对照组"
        compareValues={[47, 58, 67]}
      />,
    );
    const points = screen.getAllByRole('button');
    const readings = () => Array.from(container.querySelectorAll('.iui-line-readout b'), (element) => element.textContent);

    expect(points[2].getAttribute('aria-label')).toBe('第三批，基线 53 %，对照组 67 %');
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    fireEvent.pointerEnter(points[2]);
    expect(readings()).toEqual(['53 %', '67 %']);
    fireEvent.pointerLeave(container.querySelector('.iui-line-plot')!);
    expect(readings()).toEqual([]);

    act(() => points[0].focus());
    fireEvent.keyDown(points[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(points[1]);
    expect(readings()).toEqual(['47 %', '58 %']);
    fireEvent.keyDown(points[1], { key: 'End' });
    expect(document.activeElement).toBe(points[2]);
    expect(readings()).toEqual(['53 %', '67 %']);
    fireEvent.keyDown(points[2], { key: 'Escape' });
    expect(readings()).toEqual([]);
  });

  it('在环图中保留零值类别，避免零值或极大合计破坏环形绘制', () => {
    const { container, rerender } = render(
      <DonutChart label="成本" labels={['运行', '缓存', '校验']} values={[0.1, 0.2, 0]} unit="元" />,
    );
    expect(container.querySelector('.iui-donut-summary strong')?.textContent).toBe('0.30 元');
    expect(container.querySelectorAll('.iui-donut-segment')).toHaveLength(2);
    expect(screen.getByText('校验')).toBeTruthy();
    expect(screen.getByText('0 元')).toBeTruthy();

    rerender(<DonutChart label="成本" labels={['重排', '其他']} values={[110 * 0.018, 16.5]} unit="$" />);
    expect(screen.getByText('1.98 $')).toBeTruthy();

    rerender(<DonutChart label="成本" labels={['运行', '缓存']} values={[0, 0]} />);
    expect(container.querySelectorAll('.iui-donut-segment')).toHaveLength(0);
    expect(container.querySelector('.iui-donut-summary strong')?.textContent).toBe('0');

    rerender(<DonutChart label="成本" labels={['运行', '缓存']} values={[Number.MAX_VALUE, Number.MAX_VALUE]} />);
    expect(container.querySelectorAll('.iui-donut-segment[stroke-dasharray="0.5 1"]')).toHaveLength(2);
    expect(container.querySelector('.iui-donut-summary strong')?.textContent).not.toMatch(/NaN|Infinity/u);

    rerender(<DonutChart label="成本" labels={['运行', '缓存']} values={[Number.MAX_VALUE, 0]} />);
    expect(container.querySelector('.iui-donut-summary strong')?.textContent).toBe(String(Number.MAX_VALUE));
  });

  it('同时呈现分支连线、节点名称及可读连接关系', () => {
    const { container } = render(
      <Diagram
        label="步骤"
        levels={[['准备'], ['拣货', '计数'], ['核对']]}
        edges={[['准备', '拣货'], ['准备', '计数'], ['准备', '核对']]}
      />,
    );
    expect(container.querySelectorAll('.iui-diagram-edge')).toHaveLength(3);
    expect(screen.getByText('查看连线')).toBeTruthy();
    expect(screen.getByText('准备 → 核对').tagName).toBe('LI');
    expect(screen.getByText('计数').getAttribute('data-node-name')).toBe('计数');
  });

  it('离线地图按经纬度投影，并按相同顺序列出读数', async () => {
    const { container } = render(
      <GeoMap label="地点" labels={['北端', '南端']} latitudes={[90, -90]} longitudes={[-180, 180]} />,
    );
    const map = container.querySelector('.iui-geo-map');
    await waitFor(() => expect(map?.querySelector('path')?.getAttribute('d')?.length).toBeGreaterThan(100));
    const pins = Array.from(map!.querySelectorAll('.iui-geo-pin'), (pin) => pin.getAttribute('transform'));
    expect(pins).toEqual(['translate(0 0)', 'translate(360 180)']);
    expect(screen.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      '北端纬度 90°，经度 -180°',
      '南端纬度 -90°，经度 180°',
    ]);
    expect(container.querySelector('image, [href], [src]')).toBeNull();
  });
});
