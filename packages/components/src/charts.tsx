import type { UINode } from '@iui/protocol';
import { useCopyEntryRef, useCopyNumberRef } from './copy-scope';
import { formatNumber } from './format-number';
import { useEffect, useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import './charts.css';
import './visual-charts.css';

export { Diagram } from './diagram';

type ChartProps = Omit<Extract<UINode, { type: 'BarChart' }>['props'], 'labels' | 'values'> & {
  labels: readonly string[];
  values: readonly number[];
};
type LineChartProps = ChartProps & {
  seriesName?: string;
  compareName?: string;
  compareValues?: readonly number[];
};
type ScatterChartProps = Omit<Extract<UINode, { type: 'ScatterChart' }>['props'], 'labels' | 'xValues' | 'yValues'> & {
  labels: readonly string[];
  xValues: readonly number[];
  yValues: readonly number[];
};
type DonutChartProps = Omit<Extract<UINode, { type: 'DonutChart' }>['props'], 'labels' | 'values'>
  & Pick<ChartProps, 'labels' | 'values'>;
type GeoMapProps = Omit<Extract<UINode, { type: 'GeoMap' }>['props'], 'labels' | 'latitudes' | 'longitudes'> & {
  labels: readonly string[];
  latitudes: readonly number[];
  longitudes: readonly number[];
};

function isReadableDecimal(value: number) {
  return Math.abs(value) < 1e21;
}

function formatValue(value: number): string {
  return isReadableDecimal(value) ? formatNumber(value) : value.toString();
}

function chartReadings(values: readonly number[], unit?: string) {
  return values.filter(isReadableDecimal).map(value => ({ value, unit }));
}

type PlotBounds = { top: number; bottom: number; left: number; right: number };

function PlotGrid({ plot, ticks, vertical }: { plot: PlotBounds; ticks: readonly number[]; vertical?: boolean }) {
  return ticks.map((tick) => {
    const y = plot.top + (plot.bottom - plot.top) * tick;
    const x = plot.left + (plot.right - plot.left) * tick;
    return (
      <g key={tick}>
        <line className="iui-chart-gridline" x1={plot.left} x2={plot.right} y1={y} y2={y} />
        {vertical && <line className="iui-chart-gridline" x1={x} x2={x} y1={plot.top} y2={plot.bottom} />}
      </g>
    );
  });
}

function chartScale(minimum: number, maximum: number) {
  const span = maximum - minimum;
  if (span === 0) return () => 0.5;
  if (Number.isFinite(span)) return (value: number) => (value - minimum) / span;
  // 两个极值跨过 0 时，先减半以避免求差溢出。
  const halfMinimum = minimum / 2;
  const halfSpan = maximum / 2 - halfMinimum;
  return (value: number) => (value / 2 - halfMinimum) / halfSpan;
}

function Chart({
  label, labels, values, unit, tone, showGrid, kind, seriesName, compareName, compareValues,
}: LineChartProps & { kind: 'bar' | 'line' | 'area' }) {
  const titleId = useId();
  const areaFillId = `${titleId}-fill`;
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [tabIndex, setTabIndex] = useState(0);
  const hasTrend = kind !== 'bar';
  const comparison = kind === 'line' && compareName !== undefined && compareValues !== undefined;
  const readings = useMemo(() => [
    ...chartReadings(values, unit), ...chartReadings(comparison ? compareValues : [], unit),
  ], [values, comparison, compareValues, unit]);
  const dataCopyRef = useCopyEntryRef<HTMLDListElement>(readings);
  const series = [{ name: seriesName ?? '主序列', values, key: 'primary' }];
  if (comparison) series.push({ name: compareName, values: compareValues, key: 'comparison' });
  const plot = { top: 9, bottom: comparison ? 189 : 119, left: 10, right: 390 };
  const maximum = series.reduce(
    (highest, { values: points }) => points.reduce((max, value) => Math.max(max, value), highest), 0,
  ) || 1;
  const plotHeight = plot.bottom - plot.top;
  // 百分比对比图在数据两端留出一个十位刻度，避免走势挤在顶部。
  const percent = comparison && unit === '%' && maximum <= 100;
  const minimum = percent ? series.reduce(
    (lowest, { values: points }) => points.reduce((min, value) => Math.min(min, value), lowest), 100,
  ) : 0;
  const low = percent ? Math.max(0, Math.floor(minimum / 10) * 10 - 10) : 0;
  const high = percent ? Math.min(100, Math.ceil(maximum / 10) * 10 + 10) : maximum;
  const intervals = comparison ? 4 : 3;
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => i / intervals);
  const slot = (plot.right - plot.left) / Math.max(labels.length, 1);
  const barWidth = Math.min(slot * 0.56, 36);
  const pointX = (index: number) => plot.left + slot * (index + 0.5);
  const scale = chartScale(low, high);
  const pointY = (value: number) => plot.bottom - scale(value) * plotHeight;
  const activeIndex = hoveredIndex ?? focusedIndex ?? -1;
  const activePoint = activeIndex >= 0 && activeIndex < labels.length;
  const activeReadings = useMemo(() => activePoint
    ? chartReadings(comparison ? [values[activeIndex], compareValues[activeIndex]] : [values[activeIndex]], unit)
    : [], [activePoint, activeIndex, values, comparison, compareValues, unit]);
  const activeCopyRef = useCopyEntryRef<HTMLDivElement>(activeReadings);
  const pointValues = (index: number) => series.map(({ name, values: points }) =>
    `${name} ${formatValue(points[index])}${unit ? ` ${unit}` : ''}`).join('，');

  function handlePointKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(labels.length - 1, index + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = labels.length - 1; break;
      case 'Escape':
        setHoveredIndex(null);
        setFocusedIndex(null);
        return;
      default: return;
    }
    event.preventDefault();
    setHoveredIndex(null);
    setFocusedIndex(next);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }

  const data = (
    <dl ref={dataCopyRef} className="iui-chart-data">
      {labels.map((pointLabel, index) => (
        <div key={index}>
          <dt>{pointLabel}</dt>
          {series.map(({ key, name, values: points }) => (
            <dd key={key}>
              {comparison && <span className="iui-line-data-name">{name}</span>}
              {formatValue(points[index])}{unit && <span> {unit}</span>}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );

  return (
    <figure className="iui-chart" aria-labelledby={titleId} data-kind={kind} data-tone={tone} data-show-grid={showGrid} data-compare={comparison}>
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无数据</p> : (
        <>
          <div className="iui-line-plot" onPointerLeave={() => setHoveredIndex(null)}>
            {comparison && <div className="iui-line-axis" aria-hidden="true">
              {ticks.map(tick => {
                const tickLabel = `${formatValue(high - tick * (high - low))}${unit ?? ''}`;
                return <span key={tick} title={tickLabel}>{tickLabel}</span>;
              })}
            </div>}
            <svg className="iui-chart-plot" viewBox={`0 0 400 ${plot.bottom + 9}`} aria-hidden="true" focusable="false">
              {kind === 'area' && labels.length > 1 && (
                <defs>
                  <linearGradient id={areaFillId} x1="0%" x2="0%" y1="0%" y2="100%">
                    <stop offset="0%" stopColor="var(--iui-chart-ink)" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="var(--iui-chart-ink)" stopOpacity="0.04" />
                  </linearGradient>
                </defs>
              )}
              {showGrid !== false && <PlotGrid plot={plot} ticks={ticks} />}
              <line className="iui-chart-baseline" x1={plot.left} x2={plot.right} y1={plot.bottom} y2={plot.bottom} />
              {activePoint && (
                <line className="iui-line-guide" x1={pointX(activeIndex)} x2={pointX(activeIndex)} y1={plot.top} y2={plot.bottom} />
              )}
              {series.map(({ key, values: points }) => {
                const coordinates = points.map((value, index) => ({ x: pointX(index), y: pointY(value) }));
                const path = hasTrend ? coordinates.map(({ x, y }) => `${x},${y}`).join(' ') : undefined;
                return (
                  <g key={key} data-series={key}>
                    {kind === 'area' && coordinates.length > 1 && (
                      <polygon className="iui-chart-area" fill={`url(#${areaFillId})`} points={`${pointX(0)},${plot.bottom} ${path} ${pointX(points.length - 1)},${plot.bottom}`} />
                    )}
                    {hasTrend && <polyline className="iui-chart-line" points={path} />}
                    {coordinates.map(({ x, y }, index) => hasTrend || y >= plot.bottom
                      ? <circle
                          className="iui-chart-point"
                          key={index}
                          data-active={activeIndex === index || undefined}
                          cx={x}
                          cy={y}
                          r={activeIndex === index ? 4.5 : 3.5}
                        />
                      : <rect className="iui-chart-bar" key={index} x={x - barWidth / 2} y={y} width={barWidth} height={plot.bottom - y} rx={3} />)}
                  </g>
                );
              })}
            </svg>
            {hasTrend && (
              <div className="iui-line-targets" role="group" aria-label="数据点">
                {labels.map((pointLabel, index) => (
                  <button
                    className="iui-line-target"
                    key={index}
                    type="button"
                    aria-label={`${pointLabel}，${pointValues(index)}`}
                    aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"
                    tabIndex={index === Math.min(tabIndex, labels.length - 1) ? 0 : -1}
                    onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHoveredIndex(index); }}
                    onFocus={() => {
                      setHoveredIndex(null);
                      setFocusedIndex(index);
                      setTabIndex(index);
                    }}
                    onBlur={() => setFocusedIndex(null)}
                    onClick={() => setFocusedIndex(index)}
                    onKeyDown={(event) => handlePointKey(event, index)}
                  />
                ))}
              </div>
            )}
            {activePoint && (
              <div
                ref={activeCopyRef}
                className="iui-line-readout"
                data-side={pointX(activeIndex) <= 200 ? 'right' : 'left'}
                style={{ '--iui-line-point-x': `${pointX(activeIndex) / 4}%` } as CSSProperties}
              >
                <strong>{labels[activeIndex]}</strong>
                {series.map(({ name, key, values: points }) => (
                  <div className="iui-line-reading" key={key} data-series={key}>
                    <span className="iui-chart-swatch" aria-hidden="true" />
                    <span>{name}</span>
                    <b>{formatValue(points[activeIndex])}{unit && <small> {unit}</small>}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
          {comparison && (
            <div className="iui-line-labels" aria-hidden="true">
              {labels.map((pointLabel, index) => <span key={index} title={pointLabel}>{pointLabel}</span>)}
            </div>
          )}
          {(comparison || seriesName) && (
            <ul className="iui-line-legend" aria-label="数据系列">
              {series.map(({ name, key }) => (
                <li key={key} data-series={key}>
                  <span className="iui-chart-swatch" aria-hidden="true" />{name}
                </li>
              ))}
            </ul>
          )}
          {comparison ? <details className="iui-chart-details"><summary>查看数据</summary>{data}</details> : data}
        </>
      )}
    </figure>
  );
}

export function BarChart(props: ChartProps) {
  return <Chart {...props} kind="bar" />;
}

export function AreaChart(props: ChartProps) {
  return <Chart {...props} kind="area" />;
}

export function LineChart(props: LineChartProps) {
  return <Chart {...props} kind="line" />;
}

function scatterAxis(values: readonly number[]) {
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const value of values) {
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  return { minimum, maximum, scale: chartScale(minimum, maximum) };
}

const scatterPlot = { top: 9, bottom: 211, left: 10, right: 390 };
const scatterTicks = [0, 0.25, 0.5, 0.75, 1];

export function ScatterChart({ label, labels, xValues, yValues, xLabel = 'X', yLabel = 'Y', tone, showGrid }: ScatterChartProps) {
  const titleId = useId();
  const readings = useMemo(() => [...chartReadings(xValues), ...chartReadings(yValues)], [xValues, yValues]);
  const copyRef = useCopyEntryRef<HTMLDListElement>(readings);
  const xAxis = scatterAxis(xValues);
  const yAxis = scatterAxis(yValues);
  const { left, right, top, bottom } = scatterPlot;

  return (
    <figure className="iui-chart" aria-labelledby={titleId} data-kind="scatter" data-tone={tone} data-show-grid={showGrid}>
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无数据</p> : (
        <>
          <div className="iui-scatter-plot" aria-hidden="true">
            <span className="iui-scatter-y-title">{yLabel}</span>
            <div className="iui-scatter-y-range">
              <span>{formatValue(yAxis.maximum)}</span>
              {yAxis.minimum !== yAxis.maximum && <span>{formatValue(yAxis.minimum)}</span>}
            </div>
            <svg className="iui-chart-plot" viewBox="0 0 400 220" aria-hidden="true" focusable="false">
              {showGrid !== false && <PlotGrid plot={scatterPlot} ticks={scatterTicks} vertical />}
              <line className="iui-chart-baseline" x1={left} x2={right} y1={bottom} y2={bottom} />
              <line className="iui-chart-baseline" x1={left} x2={left} y1={top} y2={bottom} />
              {labels.map((_, index) => (
                <circle
                  className="iui-chart-point iui-scatter-point"
                  key={index}
                  cx={left + (right - left) * xAxis.scale(xValues[index])}
                  cy={bottom - (bottom - top) * yAxis.scale(yValues[index])}
                  r={3.5}
                />
              ))}
            </svg>
            <div className="iui-scatter-x-range">
              <span>{formatValue(xAxis.minimum)}</span>
              {xAxis.minimum !== xAxis.maximum && <span>{formatValue(xAxis.maximum)}</span>}
            </div>
            <span className="iui-scatter-x-title">{xLabel}</span>
          </div>
          <dl ref={copyRef} className="iui-chart-data">
            {labels.map((pointLabel, index) => (
              <div key={index}>
                <dt>{pointLabel}</dt>
                <dd><span>{xLabel} </span>{formatValue(xValues[index])}</dd>
                <dd><span>{yLabel} </span>{formatValue(yValues[index])}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </figure>
  );
}

export function DonutChart({ label, labels, values, unit, size }: DonutChartProps) {
  const titleId = useId();
  const maximum = values.reduce((highest, value) => Math.max(value, highest), 0);
  const relativeValues = useMemo(() => values.map((value) => maximum === 0 ? 0 : value / maximum), [values, maximum]);
  const relativeTotal = relativeValues.reduce((sum, value) => sum + value, 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  const totalCopyRef = useCopyNumberRef<HTMLDivElement>(total, undefined, unit);
  const segments = useMemo(() => {
    let offset = 0;
    return relativeValues.map((value) => {
      const fraction = relativeTotal === 0 ? 0 : value / relativeTotal;
      const segment = { fraction, offset };
      offset += fraction;
      return segment;
    });
  }, [relativeValues, relativeTotal]);
  const readings = useMemo(() => [
    ...chartReadings(values, unit), ...segments.map(({ fraction }) => ({ value: fraction * 100, unit: '%' })),
  ], [values, unit, segments]);
  const legendCopyRef = useCopyEntryRef<HTMLDListElement>(readings);
  // Keep shares and the total readable even when adding finite values overflows.
  const totalText = !Number.isFinite(total)
    ? `${formatNumber(maximum / 1e308 * relativeTotal)} × 10³⁰⁸`
    : formatValue(total);
  return (
    <figure className="iui-chart iui-donut" aria-labelledby={titleId} data-size={size}>
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无数据</p> : (
        <div className="iui-donut-layout">
          <div className="iui-donut-plot">
            <svg className="iui-chart-plot" viewBox="0 0 128 128" aria-hidden="true" focusable="false">
              <circle className="iui-donut-track" cx="64" cy="64" r="53" />
              {segments.map(({ fraction, offset: start }, index) => fraction > 0 && (
                <circle
                  className="iui-donut-segment"
                  key={index}
                  data-color={index % 6}
                  cx="64" cy="64" r="53"
                  pathLength="1"
                  transform="rotate(-90 64 64)"
                  strokeDasharray={`${fraction} 1`}
                  strokeDashoffset={-start}
                />
              ))}
            </svg>
            <div ref={isReadableDecimal(total) ? totalCopyRef : undefined} className="iui-donut-summary">
              <strong>{totalText}{unit && <small> {unit}</small>}</strong>
              <span>合计</span>
            </div>
          </div>
          <dl ref={legendCopyRef} className="iui-donut-legend">
            {labels.map((name, index) => (
              <div key={index}>
                <dt><span className="iui-chart-swatch" data-color={index % 6} aria-hidden="true" />{name}</dt>
                <dd>
                  {formatValue(values[index])}{unit && ` ${unit}`}
                  <small>{formatNumber(segments[index].fraction * 100)}%</small>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </figure>
  );
}

export function GeoMap({ label, labels, latitudes, longitudes, tone }: GeoMapProps) {
  const titleId = useId();
  const readings = useMemo(() => [...chartReadings(latitudes, '°'), ...chartReadings(longitudes, '°')], [latitudes, longitudes]);
  const copyRef = useCopyEntryRef<HTMLOListElement>(readings);
  const [land, setLand] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void import('./world').then(
      ({ worldPath }) => { if (active) setLand(worldPath); },
      () => { if (active) setLand(null); },
    );
    return () => { active = false; };
  }, []);

  return (
    <figure className="iui-chart iui-geo" aria-labelledby={titleId} data-tone={tone}>
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无地点</p> : (
        <>
          {land === null ? <p className="iui-chart-empty">底图加载失败，地点坐标见下方列表。</p> :
          <svg className="iui-chart-plot iui-geo-map" viewBox="-14 -14 388 208" aria-hidden="true" focusable="false">
            {land && <path className="iui-geo-land" d={land} />}
            {labels.map((_, index) => (
              <g className="iui-geo-pin" key={index} transform={`translate(${longitudes[index] + 180} ${90 - latitudes[index]})`}>
                <circle r={index < 9 ? '0.78em' : '0.94em'} />
                <text textAnchor="middle" dominantBaseline="central">{index + 1}</text>
              </g>
            ))}
          </svg>}
          <ol ref={copyRef} className="iui-geo-data">
            {labels.map((name, index) => (
              <li key={index}>
                <span>{name}</span>
                <small>纬度 {formatValue(latitudes[index])}°，经度 {formatValue(longitudes[index])}°</small>
              </li>
            ))}
          </ol>
        </>
      )}
    </figure>
  );
}
