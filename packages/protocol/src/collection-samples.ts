import { maxProgramBytes } from './program-input';
import type { UINode } from './types';

type Props = Record<string, unknown>;
type DynamicFields = ReadonlySet<string>;

function staticLength(props: Props, dynamic: DynamicFields, field: string): number | undefined {
  const value = props[field];
  return !dynamic.has(field) && Array.isArray(value) ? value.length : undefined;
}

function fillTableSamples(props: Props, dynamic: DynamicFields): void {
  const firstRow: unknown = !dynamic.has('rows') && Array.isArray(props.rows) ? props.rows[0] : undefined;
  const emphasis = props.emphasisColumn;
  // Each nonempty title uses at least four bytes including JSON syntax.
  const minWidth = !dynamic.has('emphasisColumn') && typeof emphasis === 'number' &&
    Number.isInteger(emphasis) && emphasis >= 0 && emphasis < maxProgramBytes / 4
    ? emphasis + 1 : 1;
  const width = staticLength(props, dynamic, 'columns') ??
    (Array.isArray(firstRow) ? firstRow.length : undefined) ??
    staticLength(props, dynamic, 'columnAligns') ?? minWidth;

  if (dynamic.has('columns')) props.columns = Array<string>(width).fill('A');
  if (dynamic.has('rows')) props.rows = [];
  if (dynamic.has('columnAligns')) props.columnAligns = Array<string>(width).fill('start');
}

function fillSeriesSamples(props: Props, dynamic: DynamicFields, series: readonly string[]): void {
  let length = staticLength(props, dynamic, 'labels');
  for (const field of series) length ??= staticLength(props, dynamic, field);
  length ??= 1;

  if (dynamic.has('labels')) props.labels = Array<string>(length).fill('A');
  for (const field of series) {
    if (dynamic.has(field)) props[field] = Array<number>(length).fill(0);
  }
}

function levelsForEdges(edges: unknown[]): string[][] | undefined {
  const nodes = new Map<string, { incoming: number; targets: string[] }>();
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2) return;
    const [from, to] = edge as unknown[];
    if (typeof from !== 'string' || typeof to !== 'string') return;
    if (!nodes.has(from)) nodes.set(from, { incoming: 0, targets: [] });
    if (!nodes.has(to)) nodes.set(to, { incoming: 0, targets: [] });
    nodes.get(from)!.targets.push(to);
    nodes.get(to)!.incoming++;
  }

  const levels: string[][] = [];
  let remaining = nodes.size;
  let level = [...nodes].filter(([, node]) => node.incoming === 0).map(([name]) => name);
  while (level.length > 0) {
    levels.push(level);
    remaining -= level.length;
    const next: string[] = [];
    for (const name of level) {
      for (const target of nodes.get(name)!.targets) {
        if (--nodes.get(target)!.incoming === 0) next.push(target);
      }
    }
    level = next;
  }
  if (remaining === 0 && levels.length > 0) return levels;
}

export function fillCollectionSamples(type: UINode['type'], props: Props, dynamic: DynamicFields, childCount?: number): void {
  switch (type) {
    case 'Table':
      fillTableSamples(props, dynamic);
      break;
    case 'BarChart':
    case 'AreaChart':
    case 'DonutChart':
      fillSeriesSamples(props, dynamic, ['values']);
      break;
    case 'LineChart':
      fillSeriesSamples(props, dynamic, ['values', 'compareValues']);
      break;
    case 'GeoMap':
      fillSeriesSamples(props, dynamic, ['latitudes', 'longitudes']);
      break;
    case 'ScatterChart':
      fillSeriesSamples(props, dynamic, ['xValues', 'yValues']);
      break;
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox':
      if (dynamic.has('options') && typeof props.value === 'string') props.options = [props.value];
      break;
    case 'MultiSelect':
      if (dynamic.has('options') && Array.isArray(props.value)) {
        props.options = props.value.length ? [...props.value] : ['示例'];
      }
      break;
    case 'Tabs': {
      if (!dynamic.has('options') || typeof props.value !== 'string') break;
      const total = childCount ?? 1;
      if (!Number.isSafeInteger(total) || total < 0 || total > maxProgramBytes / 4) break;
      const options = new Set<string>(total ? [props.value] : []);
      for (let index = 1; options.size < total; index++) options.add(`面板 ${index}`);
      props.options = [...options];
      break;
    }
    case 'Diagram':
      if (dynamic.has('edges')) props.edges = [];
      else if (dynamic.has('levels') && Array.isArray(props.edges)) {
        const levels = levelsForEdges(props.edges);
        if (levels) props.levels = levels;
      }
      break;
  }
}
