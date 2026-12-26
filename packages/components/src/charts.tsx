import type { UINode } from '@iui/protocol';
import { useEffect, useId, useState, type CSSProperties, type KeyboardEvent } from 'react';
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
type DonutChartProps = Omit<Extract<UINode, { type: 'DonutChart' }>['props'], 'labels' | 'values'>
  & Pick<ChartProps, 'labels' | 'values'>;
type GeoMapProps = Omit<Extract<UINode, { type: 'GeoMap' }>['props'], 'labels' | 'latitudes' | 'longitudes'> & {
  labels: readonly string[];
  latitudes: readonly number[];
  longitudes: readonly number[];
};

const valueFormatter = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 21 });

function formatValue(value: number): string {
  const magnitude = Math.abs(value);
  return magnitude !== 0 && (magnitude < 1e-6 || magnitude >= 1e21)
    ? value.toString()
    : valueFormatter.format(value === 0 ? 0 : value);
}

function Chart({
  label, labels, values, unit, tone, showGrid, kind, seriesName, compareName, compareValues,
}: LineChartProps & { kind: 'bar' | 'line' }) {
  const titleId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [tabIndex, setTabIndex] = useState(0);
  const line = kind === 'line';
  const comparison = line && compareName !== undefined && compareValues !== undefined;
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
  const pointY = (value: number) => plot.bottom - (value - low) / (high - low) * plotHeight;
  const activeIndex = hoveredIndex ?? focusedIndex ?? -1;
  const activePoint = activeIndex >= 0 && activeIndex < labels.length;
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
    <dl className="iui-chart-data">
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
              {ticks.map(t => <span key={t}>{formatValue(high - t * (high - low))}{unit}</span>)}
            </div>}
            <svg className="iui-chart-plot" viewBox={`0 0 400 ${plot.bottom + 9}`} aria-hidden="true" focusable="false">
              {showGrid !== false && ticks.map((t) => {
                const y = plot.top + plotHeight * t;
                return <line className="iui-chart-gridline" key={t} x1={plot.left} x2={plot.right} y1={y} y2={y} />;
              })}
              <line className="iui-chart-baseline" x1={plot.left} x2={plot.right} y1={plot.bottom} y2={plot.bottom} />
              {activePoint && (
                <line className="iui-line-guide" x1={pointX(activeIndex)} x2={pointX(activeIndex)} y1={plot.top} y2={plot.bottom} />
              )}
              {series.map(({ key, values: points }) => (
                <g key={key} data-series={key}>
                  {line && <polyline className="iui-chart-line" points={points.map((value, index) => `${pointX(index)},${pointY(value)}`).join(' ')} />}
                  {points.map((value, index) => {
                    const x = pointX(index);
                    const y = pointY(value);
                    return !line && y < plot.bottom
                      ? <rect className="iui-chart-bar" key={index} x={x - barWidth / 2} y={y} width={barWidth} height={plot.bottom - y} rx={3} />
                      : <circle className="iui-chart-point" key={index} cx={x} cy={y} r={activeIndex === index ? 4.5 : 3.5} />;
                  })}
                </g>
              ))}
            </svg>
            {line && (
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
                className="iui-line-readout"
                data-side={pointX(activeIndex) <= 200 ? 'right' : 'left'}
                style={{ '--iui-line-point-x': `${pointX(activeIndex) / 4}%` } as CSSProperties}
              >
                <strong>{labels[activeIndex]}</strong>
                {series.map(({ name, key, values: points }) => (
                  <div className="iui-line-reading" key={key} data-series={key}>
                    <span className="iui-chart-swatch" aria-hidden="true" />
                    <span>{name}</span>
                    <b>{formatValue(points[activeIndex])}{unit && ` ${unit}`}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
          {comparison && (
            <div className="iui-line-labels" aria-hidden="true">
              {labels.map((pointLabel, index) => <span key={index}>{pointLabel}</span>)}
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

export function LineChart(props: LineChartProps) {
  return <Chart {...props} kind="line" />;
}

const totalFormatter = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 15 });
const shareFormatter = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export function DonutChart({ label, labels, values, unit, size }: DonutChartProps) {
  const titleId = useId();
  const maximum = values.reduce((highest, value) => Math.max(value, highest), 0);
  const relativeValues = values.map((value) => maximum === 0 ? 0 : value / maximum);
  const relativeTotal = relativeValues.reduce((sum, value) => sum + value, 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  const exactTotal = Number.isSafeInteger(total) || values.length === 1 || total >= 1e21 || (total > 0 && total < 1e-6);
  // Keep shares and the total readable even when adding finite values overflows.
  const totalText = !Number.isFinite(total)
    ? `${totalFormatter.format(maximum / 1e308 * relativeTotal)} × 10³⁰⁸`
    : exactTotal ? formatValue(total) : totalFormatter.format(total);
  let offset = 0;
  const segments = relativeValues.map((value) => {
    const fraction = relativeTotal === 0 ? 0 : value / relativeTotal;
    const segment = { fraction, offset };
    offset += fraction;
    return segment;
  });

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
            <div className="iui-donut-summary">
              <strong>{totalText}{unit && <small> {unit}</small>}</strong>
              <span>合计</span>
            </div>
          </div>
          <dl className="iui-donut-legend">
            {labels.map((name, index) => (
              <div key={index}>
                <dt><span className="iui-chart-swatch" data-color={index % 6} aria-hidden="true" />{name}</dt>
                <dd>
                  {formatValue(values[index])}{unit && ` ${unit}`}
                  <small>{shareFormatter.format(segments[index].fraction)}</small>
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
          <svg className="iui-chart-plot iui-geo-map" viewBox="-7 -7 374 194" aria-hidden="true" focusable="false">
            {land && <path className="iui-geo-land" d={land} />}
            {labels.map((_, index) => (
              <g className="iui-geo-pin" key={index} transform={`translate(${longitudes[index] + 180} ${90 - latitudes[index]})`}>
                <circle r={index < 9 ? 4.5 : 5.5} />
                <text textAnchor="middle" dominantBaseline="central">{index + 1}</text>
              </g>
            ))}
          </svg>}
          <ol className="iui-geo-data">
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
