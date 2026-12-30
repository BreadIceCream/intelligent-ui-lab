import type { UINode } from '@iui/protocol';
import { useCopyEntryRef, useCopyNumberRef } from './copy-scope';
import { formatNumber } from './format-number';
import { useEffect, useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import './charts.css';
import './visual-charts.css';

export { Diagram } from './diagram';

type ChartData = {
  labels: readonly string[];
  values: readonly number[];
};
type ValueChartProps<Type extends 'BarChart' | 'AreaChart' | 'LineChart' | 'DonutChart'> =
  Omit<Extract<UINode, { type: Type }>['props'], keyof ChartData | 'compareValues'> & ChartData;
type BarChartProps = ValueChartProps<'BarChart'>;
type AreaChartProps = ValueChartProps<'AreaChart'>;
type LineChartProps = ValueChartProps<'LineChart'> & {
  compareValues?: readonly number[];
};
type ChartProps = (BarChartProps & { kind: 'bar' }) | (AreaChartProps & { kind: 'area' }) | (LineChartProps & { kind: 'line' });
type ScatterChartProps = Omit<Extract<UINode, { type: 'ScatterChart' }>['props'], 'labels' | 'xValues' | 'yValues'> & {
  labels: readonly string[];
  xValues: readonly number[];
  yValues: readonly number[];
};
type DonutChartProps = ValueChartProps<'DonutChart'>;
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

function formatAxisValue(value: number): string {
  const magnitude = Math.abs(value);
  return magnitude >= 1e6 || (magnitude > 0 && magnitude < 0.01)
    ? value.toExponential(1).replace('.0e', 'e') : formatValue(value);
}

function chartReadings(values: readonly number[], unit?: string) {
  return values.filter(isReadableDecimal).map(value => ({ value, unit }));
}

type PlotBounds = { top: number; bottom: number; left: number; right: number };

function PlotGrid({ plot, ticks, direction = 'horizontal' }: { plot: PlotBounds; ticks: readonly number[]; direction?: 'horizontal' | 'vertical' | 'both' }) {
  return ticks.map((tick) => {
    const y = plot.top + (plot.bottom - plot.top) * tick;
    const x = plot.left + (plot.right - plot.left) * tick;
    return (
      <g key={tick}>
        {direction !== 'vertical' && <line className="iui-chart-gridline" x1={plot.left} x2={plot.right} y1={y} y2={y} />}
        {direction !== 'horizontal' && <line className="iui-chart-gridline" x1={x} x2={x} y1={plot.top} y2={plot.bottom} />}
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

function ChartDetails({ label = '查看数据', count, open, onOpenChange, children }: {
  label?: string; count: number; open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode;
}) {
  return (
    <details className="iui-chart-details" open={open} onToggle={(event) => onOpenChange?.(event.currentTarget.open)}>
      <summary><span>{label}</span><span className="iui-chart-count">{count}</span></summary>
      {children}
    </details>
  );
}

function nextPoint(key: string, index: number, count: number) {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp': return Math.max(0, index - 1);
    case 'ArrowRight':
    case 'ArrowDown': return Math.min(count - 1, index + 1);
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return undefined;
  }
}

function Chart(props: ChartProps) {
  const { label, labels, values, unit, tone, showGrid, defaultOpen, kind } = props;
  const horizontal = kind === 'bar' && props.orientation === 'horizontal';
  const strokeWidth = kind === 'bar' ? undefined : props.strokeWidth;
  const showDots = kind !== 'bar' && props.showDots !== false;
  const seriesName = kind === 'line' ? props.seriesName : undefined;
  const compareName = kind === 'line' ? props.compareName : undefined;
  const compareValues = kind === 'line' ? props.compareValues : undefined;
  const titleId = useId();
  const areaFillId = `${titleId}-fill`;
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [tabIndex, setTabIndex] = useState(0);
  const [hasDetailsPreference] = useState(defaultOpen !== undefined);
  const [detailsOpen, setDetailsOpen] = useState(defaultOpen ?? false);
  const hasTrend = kind !== 'bar';
  const comparison = kind === 'line' && compareName !== undefined && compareValues !== undefined;
  const hasDetails = hasTrend || labels.length > 4 || hasDetailsPreference;
  const readings = useMemo(() => [
    ...chartReadings(values, unit), ...chartReadings(comparison ? compareValues : [], unit),
  ], [values, comparison, compareValues, unit]);
  const dataCopyRef = useCopyEntryRef<HTMLDListElement>(readings);
  const series = [{ name: seriesName ?? '主序列', values, key: 'primary' }];
  if (comparison) series.push({ name: compareName, values: compareValues, key: 'comparison' });
  const plot = { top: 9, bottom: horizontal ? 9 + labels.length * 36 : comparison ? 189 : 119, left: 10, right: 390 };
  const viewHeight = plot.bottom + 9;
  const maximum = series.reduce(
    (highest, { values: points }) => points.reduce((max, value) => Math.max(max, value), highest), 0,
  ) || 1;
  const plotHeight = plot.bottom - plot.top;
  const plotWidth = plot.right - plot.left;
  // 百分比对比图在数据两端留出一个十位刻度，避免走势挤在顶部。
  const percent = comparison && unit === '%' && maximum <= 100;
  const minimum = percent ? series.reduce(
    (lowest, { values: points }) => points.reduce((min, value) => Math.min(min, value), lowest), 100,
  ) : 0;
  const low = percent ? Math.max(0, Math.floor(minimum / 10) * 10 - 10) : 0;
  const high = percent ? Math.min(100, Math.ceil(maximum / 10) * 10 + 10) : maximum;
  const intervals = comparison ? 4 : 3;
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => i / intervals);
  const slot = (horizontal ? plotHeight : plotWidth) / Math.max(labels.length, 1);
  const barWidth = Math.min(slot * 0.56, 36);
  const categoryPosition = (index: number) => (horizontal ? plot.top : plot.left) + slot * (index + 0.5);
  const scale = chartScale(low, high);
  const valuePosition = (value: number) => horizontal
    ? plot.left + scale(value) * plotWidth
    : plot.bottom - scale(value) * plotHeight;
  const activeIndex = hoveredIndex ?? focusedIndex ?? -1;
  const activePoint = activeIndex >= 0 && activeIndex < labels.length;
  const readingIndex = activePoint ? activeIndex : 0;
  const visibleReading = labels.length > 0 && hasDetails && (hasTrend || labels.length > 4 || !detailsOpen);
  const highlightedIndex = visibleReading ? readingIndex : activeIndex;
  const currentReadings = useMemo(() => visibleReading
    ? chartReadings(comparison ? [values[readingIndex], compareValues[readingIndex]] : [values[readingIndex]], unit)
    : [], [visibleReading, readingIndex, values, comparison, compareValues, unit]);
  const currentCopyRef = useCopyEntryRef<HTMLDivElement>(currentReadings);
  const pointValues = (index: number) => series.map(({ name, values: points }) =>
    `${name} ${formatValue(points[index])}${unit ? ` ${unit}` : ''}`).join('，');

  function selectPoint(index: number) {
    setHoveredIndex(null);
    setFocusedIndex(index);
    setTabIndex(index);
  }

  function handlePointKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'Escape') {
      setHoveredIndex(null);
      setFocusedIndex(null);
      return;
    }
    const next = nextPoint(event.key, index, labels.length);
    if (next === undefined) return;
    event.preventDefault();
    selectPoint(next);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }

  const data = (
    <dl ref={dataCopyRef} className="iui-chart-data">
      {labels.map((pointLabel, index) => (
        <div key={index} data-active={index === activeIndex || undefined}>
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
    <figure
      className="iui-chart"
      aria-labelledby={titleId}
      data-kind={kind}
      data-tone={tone}
      data-show-grid={showGrid}
      data-compare={comparison}
      data-orientation={horizontal ? 'horizontal' : undefined}
      style={strokeWidth === undefined ? undefined : { '--iui-chart-line-width': `${strokeWidth}px` } as CSSProperties}
    >
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无数据</p> : (
        <>
          <div className="iui-chart-graph" style={horizontal ? {
            '--iui-chart-row-count': labels.length,
            '--iui-chart-vertical-inset': `${100 * plot.top / viewHeight}%`,
          } as CSSProperties : undefined}>
            {horizontal && (
              <div className="iui-bar-categories" aria-hidden="true">
                {labels.map((pointLabel, index) => <span key={index} title={pointLabel}>{pointLabel}</span>)}
              </div>
            )}
            <div className="iui-line-plot" onPointerLeave={() => setHoveredIndex(null)}>
              {comparison && <div className="iui-line-axis" aria-hidden="true">
                {ticks.map(tick => {
                  const tickLabel = `${formatAxisValue(high - tick * (high - low))}${unit ?? ''}`;
                  return <span key={tick} title={tickLabel}>{tickLabel}</span>;
                })}
              </div>}
              <svg className="iui-chart-plot" viewBox={`0 0 400 ${viewHeight}`} preserveAspectRatio={horizontal ? 'none' : undefined} aria-hidden="true" focusable="false">
                {kind === 'area' && labels.length > 1 && (
                  <defs>
                    <linearGradient id={areaFillId} x1="0%" x2="0%" y1="0%" y2="100%">
                      <stop offset="0%" stopColor="var(--iui-chart-ink)" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="var(--iui-chart-ink)" stopOpacity="0.04" />
                    </linearGradient>
                  </defs>
                )}
                {showGrid !== false && <PlotGrid plot={plot} ticks={ticks} direction={horizontal ? 'vertical' : 'horizontal'} />}
                <line className="iui-chart-baseline" x1={plot.left} x2={horizontal ? plot.left : plot.right} y1={horizontal ? plot.top : plot.bottom} y2={plot.bottom} />
                {visibleReading && (
                  <line className="iui-line-guide" {...(horizontal ? {
                    x1: plot.left, x2: plot.right, y1: categoryPosition(readingIndex), y2: categoryPosition(readingIndex),
                  } : {
                    x1: categoryPosition(readingIndex), x2: categoryPosition(readingIndex), y1: plot.top, y2: plot.bottom,
                  })} />
                )}
                {series.map(({ key, values: points }) => {
                  const coordinates = points.map((value, index) => {
                    const category = categoryPosition(index);
                    const position = valuePosition(value);
                    return horizontal ? { x: position, y: category } : { x: category, y: position };
                  });
                  const path = hasTrend ? coordinates.map(({ x, y }) => `${x},${y}`).join(' ') : undefined;
                  return (
                    <g key={key} data-series={key}>
                      {kind === 'area' && coordinates.length > 1 && (
                        <polygon className="iui-chart-area" fill={`url(#${areaFillId})`} points={`${categoryPosition(0)},${plot.bottom} ${path} ${categoryPosition(points.length - 1)},${plot.bottom}`} />
                      )}
                      {hasTrend && <polyline className="iui-chart-line" points={path} />}
                      {coordinates.map(({ x, y }, index) => {
                        const highlighted = highlightedIndex === index;
                        if (hasTrend && !showDots && !highlighted) return null;
                        const length = horizontal ? x - plot.left : plot.bottom - y;
                        if (hasTrend || length <= 0) return (
                          <circle className="iui-chart-point" key={index} data-active={highlighted || undefined} cx={x} cy={y} r={highlighted ? 4.5 : 3.5} />
                        );
                        const bounds = horizontal
                          ? { x: plot.left, y: y - barWidth / 2, width: length, height: barWidth }
                          : { x: x - barWidth / 2, y, width: barWidth, height: length };
                        return <rect className="iui-chart-bar" key={index} data-active={highlighted || undefined} {...bounds} rx={Math.min(barWidth / 2, 4)} />;
                      })}
                    </g>
                  );
                })}
              </svg>
              <div className="iui-line-targets" role="group" aria-label="数据点">
                {labels.map((pointLabel, index) => (
                  <button
                    className="iui-line-target"
                    key={index}
                    type="button"
                    aria-label={`${pointLabel}，${pointValues(index)}`}
                    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End Escape"
                    tabIndex={index === Math.min(tabIndex, labels.length - 1) ? 0 : -1}
                    onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHoveredIndex(index); }}
                    onFocus={() => selectPoint(index)}
                    onBlur={() => setFocusedIndex(null)}
                    onClick={() => selectPoint(index)}
                    onKeyDown={(event) => handlePointKey(event, index)}
                  />
                ))}
              </div>
            </div>
          </div>
          {hasDetails && !horizontal && (
            <div className="iui-line-labels" aria-hidden="true">
              {labels.map((pointLabel, index) => <span key={index} title={pointLabel}>{pointLabel}</span>)}
            </div>
          )}
          {visibleReading && (
            <div ref={currentCopyRef} className={`iui-chart-readout${activePoint ? ' iui-line-readout' : ''}`}>
              <strong>{labels[readingIndex]}</strong>
              <ul className="iui-line-legend iui-chart-readings" role="list" aria-label={comparison ? '数据系列' : undefined}>
                {series.map(({ name, key, values: points }) => (
                  <li className="iui-line-reading" key={key} data-series={key}>
                    <b>{formatValue(points[readingIndex])}{unit && <small> {unit}</small>}</b>
                    {(comparison || seriesName) && <span className="iui-chart-reading-label">
                      <span className="iui-chart-swatch" aria-hidden="true" />{name}
                    </span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hasDetails ? <ChartDetails count={labels.length} open={detailsOpen} onOpenChange={setDetailsOpen}>{data}</ChartDetails> : data}
        </>
      )}
    </figure>
  );
}

export function BarChart(props: BarChartProps) {
  return <Chart {...props} kind="bar" />;
}

export function AreaChart(props: AreaChartProps) {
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
const scatterWidth = 400;
const scatterHeight = 220;

export function ScatterChart({ label, labels, xValues, yValues, xLabel = 'X', yLabel = 'Y', tone, showGrid, pointSize, defaultOpen }: ScatterChartProps) {
  const titleId = useId();
  const readingId = `${titleId}-reading`;
  const [selection, setSelection] = useState<{ index: number; label: string } | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(defaultOpen ?? false);
  const readings = useMemo(() => [...chartReadings(xValues), ...chartReadings(yValues)], [xValues, yValues]);
  const copyRef = useCopyEntryRef<HTMLDListElement>(readings);
  const { left, right, top, bottom } = scatterPlot;
  const { xAxis, yAxis, points } = useMemo(() => {
    const xAxis = scatterAxis(xValues);
    const yAxis = scatterAxis(yValues);
    const points = xValues.map((value, index) => ({
      x: left + (right - left) * xAxis.scale(value),
      y: bottom - (bottom - top) * yAxis.scale(yValues[index]),
    }));
    return { xAxis, yAxis, points };
  }, [xValues, yValues, left, right, top, bottom]);
  const selectedIndex = selection && labels[selection.index] !== selection.label ? labels.indexOf(selection.label) : selection?.index ?? 0;
  if (selectedIndex < 0) setSelection(null);
  const index = Math.max(0, Math.min(hoveredIndex ?? selectedIndex, labels.length - 1));
  const currentPoint = points[index];
  const currentReadings = useMemo(() => currentPoint
    ? chartReadings([xValues[index], yValues[index]]) : [], [currentPoint, xValues, yValues, index]);
  const currentCopyRef = useCopyEntryRef<HTMLDivElement>(currentReadings);

  function pointAt(event: MouseEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.querySelector('svg')?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return index;
    let nearest = 0;
    let shortest = Infinity;
    points.forEach(({ x, y }, candidate) => {
      const dx = event.clientX - bounds.left - x / scatterWidth * bounds.width;
      const dy = event.clientY - bounds.top - y / scatterHeight * bounds.height;
      const distance = dx * dx + dy * dy;
      if (distance < shortest) {
        shortest = distance;
        nearest = candidate;
      }
    });
    return nearest;
  }

  function selectPoint(next: number) {
    setHoveredIndex(null);
    setSelection({ index: next, label: labels[next] });
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    const next = event.key === 'Escape' ? 0 : nextPoint(event.key, index, labels.length);
    if (next === undefined) return;
    event.preventDefault();
    selectPoint(next);
  }

  return (
    <figure className="iui-chart" aria-labelledby={titleId} data-kind="scatter" data-tone={tone} data-show-grid={showGrid}>
      <figcaption id={titleId}>{label}</figcaption>
      {labels.length === 0 ? <p className="iui-chart-empty">暂无数据</p> : (
        <>
          <div className="iui-scatter-plot">
            <span className="iui-scatter-y-title" aria-hidden="true">{yLabel}</span>
            <div className="iui-scatter-y-range" aria-hidden="true">
              <span title={formatValue(yAxis.maximum)}>{formatAxisValue(yAxis.maximum)}</span>
              {yAxis.minimum !== yAxis.maximum && <span title={formatValue(yAxis.minimum)}>{formatAxisValue(yAxis.minimum)}</span>}
            </div>
            <button
              type="button"
              className="iui-scatter-target"
              aria-label="浏览数据点"
              aria-describedby={readingId}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End Escape"
              onPointerMove={(event) => { if (event.pointerType !== 'touch') setHoveredIndex(pointAt(event)); }}
              onPointerLeave={() => setHoveredIndex(null)}
              onClick={(event) => selectPoint(event.detail === 0 ? (index + 1) % labels.length : pointAt(event))}
              onKeyDown={handleKey}
            >
              <svg className="iui-chart-plot" viewBox={`0 0 ${scatterWidth} ${scatterHeight}`} aria-hidden="true" focusable="false">
                {showGrid !== false && <PlotGrid plot={scatterPlot} ticks={scatterTicks} direction="both" />}
                <line className="iui-chart-baseline" x1={left} x2={right} y1={bottom} y2={bottom} />
                <line className="iui-chart-baseline" x1={left} x2={left} y1={top} y2={bottom} />
                <path className="iui-scatter-guide" d={`M${left} ${currentPoint.y}H${currentPoint.x}V${bottom}`} />
                {points.map(({ x, y }, pointIndex) => (
                  <circle className="iui-chart-point iui-scatter-point" key={pointIndex}
                    data-active={pointIndex === index || undefined} cx={x} cy={y} r={pointSize ?? (pointIndex === index ? 6 : 4.25)}
                  />
                ))}
              </svg>
            </button>
            <div className="iui-scatter-x-range" aria-hidden="true">
              <span title={formatValue(xAxis.minimum)}>{formatAxisValue(xAxis.minimum)}</span>
              {xAxis.minimum !== xAxis.maximum && <span title={formatValue(xAxis.maximum)}>{formatAxisValue(xAxis.maximum)}</span>}
            </div>
            <span className="iui-scatter-x-title" aria-hidden="true">{xLabel}</span>
          </div>
          <div id={readingId} ref={currentCopyRef} className="iui-chart-readout iui-scatter-readout" aria-live="polite" aria-atomic="true">
            <strong>{labels[index]}</strong>
            <ul className="iui-chart-readings" role="list">
              <li><b>{formatValue(xValues[index])}</b><span>{xLabel}</span></li>
              <li><b>{formatValue(yValues[index])}</b><span>{yLabel}</span></li>
            </ul>
          </div>
          <ChartDetails count={labels.length} open={detailsOpen} onOpenChange={setDetailsOpen}>
            <dl ref={copyRef} className="iui-chart-data">
              {labels.map((pointLabel, index) => (
                <div key={index}>
                  <dt>{pointLabel}</dt>
                  <dd><span>{xLabel} </span>{formatValue(xValues[index])}</dd>
                  <dd><span>{yLabel} </span>{formatValue(yValues[index])}</dd>
                </div>
              ))}
            </dl>
          </ChartDetails>
        </>
      )}
    </figure>
  );
}

export function DonutChart({ label, labels, values, unit, size, showTotal = true, showPercentage = true }: DonutChartProps) {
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
    ...chartReadings(values, unit),
    ...(showPercentage ? segments.map(({ fraction }) => ({ value: fraction * 100, unit: '%' })) : []),
  ], [values, unit, segments, showPercentage]);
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
            {showTotal && (
              <div ref={isReadableDecimal(total) ? totalCopyRef : undefined} className="iui-donut-summary" data-wide={totalText.length + (unit?.length ?? 0) > 16 || undefined}>
                <strong>{totalText}{unit && <small> {unit}</small>}</strong>
                <span>合计</span>
              </div>
            )}
          </div>
          <dl ref={legendCopyRef} className="iui-donut-legend">
            {labels.map((name, index) => (
              <div key={index}>
                <dt><span className="iui-chart-swatch" data-color={index % 6} aria-hidden="true" />{name}</dt>
                <dd>
                  {formatValue(values[index])}{unit && ` ${unit}`}
                  {showPercentage && <small>{formatNumber(segments[index].fraction * 100)}%</small>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </figure>
  );
}

export function GeoMap({ label, labels, latitudes, longitudes, tone, showCoordinates = true }: GeoMapProps) {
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

  function places(withCoordinates: boolean) {
    return (
      <ol ref={withCoordinates ? copyRef : undefined} className="iui-geo-data" role="list">
        {labels.map((name, index) => (
          <li key={index}>
            <span>{name}</span>
            {withCoordinates && <small>纬度 {formatValue(latitudes[index])}°，经度 {formatValue(longitudes[index])}°</small>}
          </li>
        ))}
      </ol>
    );
  }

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
          {places(showCoordinates)}
          {!showCoordinates && <ChartDetails label="查看坐标" count={labels.length}>{places(true)}</ChartDetails>}
        </>
      )}
    </figure>
  );
}
