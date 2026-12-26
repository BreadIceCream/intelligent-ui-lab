import type { UINode } from '@iui/protocol';
import { useId } from 'react';
import './charts.css';

type ChartProps = Omit<Extract<UINode, { type: 'BarChart' }>['props'], 'labels' | 'values'> & {
  labels: readonly string[];
  values: readonly number[];
};

const valueFormatter = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 21 });

function formatValue(value: number): string {
  const magnitude = Math.abs(value);
  return magnitude !== 0 && (magnitude < 1e-6 || magnitude >= 1e21)
    ? value.toString()
    : valueFormatter.format(value === 0 ? 0 : value);
}

function Chart({ label, labels, values, unit, tone, showGrid, kind }: ChartProps & { kind: 'bar' | 'line' }) {
  const titleId = useId();
  const plot = { top: 9, bottom: 119, left: 10, right: 390 };
  const maximum = values.reduce((highest, value) => Math.max(highest, value), 0) || 1;
  const plotHeight = plot.bottom - plot.top;
  const slot = (plot.right - plot.left) / values.length;
  const barWidth = Math.min(slot * 0.56, 36);
  const points = values.map((value, index) => ({
    x: plot.left + slot * (index + 0.5),
    y: plot.bottom - value / maximum * plotHeight,
  }));

  return (
    <figure className="iui-chart" aria-labelledby={titleId} data-kind={kind} data-tone={tone} data-show-grid={showGrid}>
      <figcaption id={titleId}>{label}</figcaption>
      <svg className="iui-chart-plot" viewBox="0 0 400 128" aria-hidden="true" focusable="false">
        {showGrid !== false && [0, 1, 2, 3].map((index) => {
          const y = plot.top + plotHeight * index / 3;
          return <line className="iui-chart-gridline" key={index} x1={plot.left} x2={plot.right} y1={y} y2={y} />;
        })}
        <line className="iui-chart-baseline" x1={plot.left} x2={plot.right} y1={plot.bottom} y2={plot.bottom} />
        {kind === 'line' && (
          <polyline className="iui-chart-line" points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />
        )}
        {points.map(({ x, y }, index) => (
          kind === 'bar' && y < plot.bottom ? (
            <rect
              className="iui-chart-bar"
              key={index}
              x={x - barWidth / 2}
              y={y}
              width={barWidth}
              height={plot.bottom - y}
              rx={3}
            />
          ) : <circle className="iui-chart-point" key={index} cx={x} cy={y} r={3.5} />
        ))}
      </svg>
      <dl className="iui-chart-data">
        {labels.map((pointLabel, index) => (
          <div key={index}>
            <dt>{pointLabel}</dt>
            <dd>{formatValue(values[index])}{unit && <span> {unit}</span>}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

export function BarChart(props: ChartProps) {
  return <Chart {...props} kind="bar" />;
}

export function LineChart(props: ChartProps) {
  return <Chart {...props} kind="line" />;
}
