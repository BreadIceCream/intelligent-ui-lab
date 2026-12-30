// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AreaChart, Diagram, DonutChart, GeoMap, LineChart, ScatterChart } from './charts';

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

  it('面积图共用读数与焦点交互，零值和极大值都保留有效坐标', () => {
    const { rerender } = render(
      <AreaChart label="净收入" labels={['四月', '五月']} values={[1.005, Number.MAX_VALUE]} unit="元" />,
    );
    const figure = screen.getByRole('figure', { name: '净收入' });
    expect(figure.querySelector('.iui-chart-area')?.getAttribute('points')).toBeTruthy();
    expect(Array.from(figure.querySelectorAll('dd'), (value) => value.textContent)).toEqual(['1.01 元', `${Number.MAX_VALUE} 元`]);
    expect(figure.querySelector('svg')?.outerHTML).not.toMatch(/NaN|Infinity/u);
    const points = screen.getAllByRole('button');
    act(() => points[0].focus());
    fireEvent.keyDown(points[0], { key: 'End' });
    expect(document.activeElement).toBe(points[1]);
    expect(figure.querySelector('.iui-line-readout b')?.textContent).toBe(`${Number.MAX_VALUE} 元`);

    rerender(<AreaChart label="净收入" labels={['四月']} values={[0]} tone="neutral" showGrid={false} />);
    expect(figure.querySelector('circle')?.getAttribute('cy')).toBe('119');
    expect(figure.querySelector('.iui-chart-gridline')).toBeNull();
    expect(figure.querySelector('dd')?.textContent).toBe('0');
  });

  it('散点图独立投影两轴的正负值，保留轴名、标签和格式化读数', () => {
    const { rerender } = render(
      <ScatterChart
        label="测量"
        labels={['起点', '中点', '终点']}
        xValues={[-Number.MAX_VALUE, 0, Number.MAX_VALUE]}
        yValues={[Number.MAX_VALUE, 0, -Number.MAX_VALUE]}
        xLabel="温差"
        yLabel="海拔"
      />,
    );
    const figure = screen.getByRole('figure', { name: '测量' });
    const coordinates = () => Array.from(figure.querySelectorAll('circle'), (point) => `${point.getAttribute('cx')},${point.getAttribute('cy')}`);
    expect(coordinates()).toEqual(['10,9', '200,110', '390,211']);
    expect(figure.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(figure.querySelectorAll('.iui-chart-gridline')).toHaveLength(10);
    expect(Array.from(figure.querySelectorAll('dt'), (point) => point.textContent)).toEqual(['起点', '中点', '终点']);
    expect(Array.from(figure.querySelectorAll('dd'), (point) => point.textContent)).toEqual([
      `温差 -${Number.MAX_VALUE}`, `海拔 ${Number.MAX_VALUE}`, '温差 0', '海拔 0', `温差 ${Number.MAX_VALUE}`, `海拔 -${Number.MAX_VALUE}`,
    ]);

    rerender(<ScatterChart label="测量" labels={['小数']} xValues={[1.005]} yValues={[-0.005]} showGrid={false} tone="neutral" />);
    expect(coordinates()).toEqual(['200,110']);
    expect(figure.querySelector('.iui-chart-gridline')).toBeNull();
    expect(figure.getAttribute('data-tone')).toBe('neutral');
    expect(Array.from(figure.querySelectorAll('dd'), (point) => point.textContent)).toEqual(['X 1.01', 'Y -0.01']);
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
    fireEvent.click(screen.getByText('查看连线'));
    // 关系分列后，整项的可读文本和按钮名称都应完整，不能依赖直接文本节点或 CSS 生成内容。
    const relation = screen.getByRole('button', { name: '在图中标记 准备 → 核对' });
    expect(relation.closest('li')?.textContent).toBe('准备 → 核对');
    expect(relation.textContent).toBe('准备 → 核对');
    expect(container.querySelector('[data-node-name="计数"]')?.textContent).toBe('计数');
  });

  it('连线详情的指针与键盘预览标记同一条边，点按可固定与解除', async () => {
    const { container } = render(
      <Diagram
        label="步骤"
        levels={[['准备'], ['拣货', '盘点'], ['核对']]}
        edges={[['准备', '拣货'], ['准备', '核对'], ['盘点', '核对']]}
      />,
    );
    const summary = screen.getByText('查看连线').closest('summary')!;
    const details = summary.closest('details')!;
    expect(summary.querySelector('.iui-chart-count')?.textContent).toBe('3');
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    const skip = screen.getByRole('button', { name: '在图中标记 准备 → 核对' });
    const branch = screen.getByRole('button', { name: '在图中标记 准备 → 拣货' });
    const endpoints = () => Array.from(container.querySelectorAll<HTMLElement>('[data-endpoint]'), (node) => [
      node.dataset.endpoint, node.dataset.nodeName,
    ]);

    fireEvent.pointerEnter(skip, { pointerType: 'touch' });
    expect(endpoints()).toEqual([]);
    fireEvent.click(skip);
    expect(skip.getAttribute('aria-pressed')).toBe('true');
    expect(endpoints()).toEqual([['source', '准备'], ['target', '核对']]);
    const markedPath = container.querySelector('.iui-diagram-edge[data-active]');
    expect(markedPath).not.toBeNull();

    fireEvent.pointerEnter(branch, { pointerType: 'mouse' });
    expect(endpoints()).toEqual([['source', '准备'], ['target', '拣货']]);
    expect(container.querySelector('.iui-diagram-edge[data-active]')).not.toBe(markedPath);
    fireEvent.pointerLeave(branch, { pointerType: 'mouse' });
    expect(container.querySelector('.iui-diagram-edge[data-active]')).toBe(markedPath);

    act(() => branch.focus());
    expect(endpoints()).toEqual([['source', '准备'], ['target', '拣货']]);
    act(() => branch.blur());
    expect(endpoints()).toEqual([['source', '准备'], ['target', '核对']]);
    fireEvent.click(skip);
    expect(skip.getAttribute('aria-pressed')).toBe('false');
    expect(endpoints()).toEqual([]);

    fireEvent.click(skip);
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    await waitFor(() => expect(endpoints()).toEqual([]));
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
