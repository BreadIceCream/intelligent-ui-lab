import { isCalendarDate } from './calendar-date';
import { checkIconGeometry } from './icon-geometry';
import { choiceOptions, readChoiceOptions } from './choice-options';
import { componentMetadata, type ComponentField } from './component-metadata';
import { sliderStepAlignment } from './slider-step';
import { alignments, componentTypes, type UINode, type ValidationResult } from './types';
import {
  ValidationError, atField, atIndex, checkFields, fail, readArray, readEventId, readNonEmptyString, readObject, readString,
  type DataObject, type Site,
} from './validation-data';

const maxDepth = 256;
const containerTypes = componentTypes.filter(type => componentMetadata[type].container);

type NumericRange = { min: number; max: number };
type ValueSource = { source: string; scale: number; offset: number; site: Site };
type TreeContext = {
  ids: Set<string>;
  numericRanges: Map<string, NumericRange>;
  valueSources: ValueSource[];
  projectedControls?: ReadonlyMap<string, ReadonlySet<string>>;
};

function readBoolean(value: unknown, site: Site): boolean {
  if (typeof value !== 'boolean') fail(site, '必须是布尔值', { code: 'validate.boolean' });
  return value;
}

function readFiniteNumber(value: unknown, site: Site): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(site, '必须是有限数值', { code: 'validate.finite-number' });
  return value;
}

function readInteger(value: unknown, site: Site, message = '必须是整数'): number {
  const number = readFiniteNumber(value, site);
  if (!Number.isInteger(number)) fail(site, message);
  return number;
}

function readSafeInteger(value: unknown, site: Site): number {
  const number = readFiniteNumber(value, site);
  if (!Number.isSafeInteger(number)) fail(site, '必须是安全整数', { code: 'validate.safe-integer' });
  return number;
}

function enumReader(choices: readonly (string | number)[]) {
  return (value: unknown, site: Site) => {
    const choice = choices.find(allowed => allowed === value);
    if (choice === undefined) fail(site, `必须是 ${choices.join(' 或 ')} 中的一项`, { code: 'validate.enum', choices });
    return choice;
  };
}

function readItems<Item>(value: unknown, site: Site, readItem: (item: unknown, site: Site) => Item): Item[] {
  return readArray(value, site).map((item, index) => readItem(item, atIndex(site, index)));
}

function readStrings(value: unknown, site: Site): string[] {
  return readItems(value, site, readString);
}

function readNumbers(value: unknown, site: Site): number[] {
  return readItems(value, site, readFiniteNumber);
}

function readMatrix(value: unknown, site: Site): string[][] {
  return readItems(value, site, readStrings);
}

function readLabels(value: unknown, site: Site): string[] {
  const labels = readArray(value, site);
  if (labels.length === 0) fail(site, '数组至少要有一项', { code: 'validate.nonempty-array' });
  return labels.map((label, index) => readNonEmptyString(label, atIndex(site, index)));
}

function readDate(value: unknown, site: Site): string {
  if (!isCalendarDate(value)) {
    fail(site, '必须是 0001–9999 年内格式为 YYYY-MM-DD 的有效公历日期', { code: 'validate.date' });
  }
  return value;
}

function checkHttpsLink(href: string, site: Site): void {
  const authority = /^https:\/\/([^/?#]+)/i.exec(href)?.[1];
  if (!authority || authority.includes('@') || /[\s\\\u0000-\u001f\u007f]/u.test(href)) {
    fail(site, '必须是显式指定主机、无凭据的 HTTPS 链接，不能含空白或反斜杠');
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    fail(site, '必须是有效的 HTTPS 链接');
  }
  if (!url.hostname) fail(site, 'HTTPS 链接必须有主机名');
}

export function readHttpsLink(value: unknown, site: Site): string {
  const href = readString(value, site);
  checkHttpsLink(href, site);
  return href;
}

function boundedInteger(min: number, max: number, message: string) {
  return (value: unknown, site: Site) => {
    const number = readInteger(value, site, message);
    if (number < min || number > max) fail(site, message);
    return number;
  };
}

function readRangeEndpoints(value: unknown, site: Site): number[] {
  const items = readArray(value, site);
  if (items.length !== 2) fail(site, '区间必须有两个端点');
  return items.map((item, index) => readFiniteNumber(item, atIndex(site, index)));
}

function readDiagramLevels(value: unknown, site: Site): string[][] {
  const rows = readArray(value, site);
  if (rows.length === 0) fail(site, '至少要有一层节点');
  return rows.map((row, index) => readLabels(row, atIndex(site, index)));
}

function readDiagramEdges(value: unknown, site: Site): string[][] {
  return readItems(value, site, (item, edgeSite) => {
    const edge = readArray(item, edgeSite);
    if (edge.length !== 2) fail(edgeSite, '每条边必须包含来源和目标两个节点名');
    return edge.map((name, index) => readNonEmptyString(name, atIndex(edgeSite, index)));
  });
}

type FieldReader = (value: unknown, site: Site) => unknown;
type BaseDomain = Exclude<ComponentField['domain'], 'enum'>;

const domainReaders: Record<BaseDomain, FieldReader> = {
  text: readString,
  nonEmpty: readNonEmptyString,
  event: readEventId,
  numeric: readFiniteNumber,
  integer: readInteger,
  safeInteger: readSafeInteger,
  flag: readBoolean,
  strings: readStrings,
  nonEmptyStrings: readLabels,
  matrix: readMatrix,
  numbers: readNumbers,
  options: readChoiceOptions,
};

const columnIndexMessage = '必须是从 0 起的有效列索引';
const readAlignment = enumReader(alignments);

// 仅在基础域之外补充结构和范围，跨字段约束留在读取之后。
const specializedReaders: Partial<Record<UINode['type'], Readonly<Record<string, FieldReader>>>> = {
  DatePicker: { min: readDate, max: readDate, value: readDate },
  Textarea: { rows: boundedInteger(2, 12, '必须是 2 到 12 之间的整数') },
  Value: { precision: boundedInteger(0, 6, '必须是 0 到 6 之间的整数') },
  RangeSlider: { value: readRangeEndpoints },
  Diagram: { levels: readDiagramLevels, edges: readDiagramEdges },
  Table: {
    columnAligns: (value, site) => readItems(value, site, readAlignment),
    emphasisColumn: boundedInteger(0, Infinity, columnIndexMessage),
  },
};

const fieldPlans = Object.fromEntries(componentTypes.map(type => {
  const { fields } = componentMetadata[type];
  const readers = Object.entries(fields).map(([key, field]) => {
    const read = field.domain === 'enum'
      ? enumReader(field.values!)
      : specializedReaders[type]?.[key] ?? domainReaders[field.domain];
    return { key, read, required: field.required, defaultValue: field.defaultValue };
  });
  return [type, readers] as const;
}));

function readProps(type: UINode['type'], input: DataObject, site: Site): DataObject {
  const { fields } = componentMetadata[type];
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(fields, key)) fail(atField(site, key), '未声明的字段');
  }

  // 有显式值时执行原域校验，只有缺省的字段才可取默认值或跳过。
  const props: DataObject = {};
  for (const { key, read, required, defaultValue } of fieldPlans[type]) {
    let value = input[key];
    if (value === undefined && !Object.hasOwn(input, key)) {
      value = defaultValue;
      if (value === undefined && !required) continue;
    }
    props[key] = read(value, atField(site, key));
  }
  return props;
}

function checkNumericBounds(min: number, max: number, hasExplicitMax: boolean, site: Site): void {
  if (min >= max) fail(atField(site, hasExplicitMax ? 'max' : 'min'), '最小值必须小于最大值', { code: 'validate.bound-order' });
}

function checkInRange(value: number, min: number, max: number, site: Site): void {
  if (value < min || value > max) {
    fail(site, `当前值必须在 ${min} 到 ${max} 之间`, { code: min === 0 && max === 100 ? 'validate.percent-range' : 'validate.value-range' });
  }
}

function checkPositiveStep(step: number | undefined, site: Site): void {
  if (step !== undefined && step <= 0) fail(atField(site, 'step'), '步长必须大于 0', { code: 'validate.positive-step' });
}

function checkStepAlignment(min: number, max: number, value: number, step: number, site: Site, valueSite: Site, projected: boolean): void {
  const aligned = sliderStepAlignment(min, max, value, step);
  if (!aligned.max) fail(atField(site, 'max'), '最大值必须能从最小值按步长到达');
  if (!projected && !aligned.value) fail(valueSite, '当前值必须能从最小值按步长到达');
}

function checkValueResult(value: number, scale: number, offset: number, site: Site): void {
  if (!Number.isFinite(value * scale + offset)) fail(site, '换算结果必须是有限数值');
}

function checkValueSources({ ids, numericRanges, valueSources }: TreeContext): void {
  for (const { source, scale, offset, site } of valueSources) {
    if (!ids.has(source)) fail(site, '引用的节点不存在');
    const range = numericRanges.get(source);
    if (range === undefined) {
      fail(site, '必须引用同一棵树中的 Slider、Stepper 或 NumberInput 节点');
    }
    checkValueResult(range.min, scale, offset, site);
    checkValueResult(range.max, scale, offset, site);
  }
}

function readChildren(value: unknown, site: Site, context: TreeContext, depth: number): UINode[] {
  const childSite = atField(site, 'children');
  return readArray(value, childSite).map((child, index) =>
    readNode(child, atIndex(childSite, index).path, context, depth + 1),
  );
}

function checkSeriesLength(values: readonly number[], length: number, site: Site): void {
  if (values.length !== length) fail(site, '数值的数量必须与数据标签一致', { code: 'validate.series-length' });
}

function checkSeries(values: readonly number[], length: number, site: Site, bounds?: [number, number]): void {
  checkSeriesLength(values, length, site);
  const [min, max] = bounds ?? [0, Infinity];
  for (const [index, value] of values.entries()) {
    if (value < min || value > max) {
      fail(atIndex(site, index), bounds ? `必须是 ${min} 到 ${max} 之间的数值` : '必须是非负数值',
        bounds ? undefined : { code: 'validate.nonnegative-number' });
    }
  }
}

function checkDiagram({ levels, edges }: Extract<UINode, { type: 'Diagram' }>['props'], site: Site): void {
  const nodeLevels = new Map<string, number>();
  const levelsSite = atField(site, 'levels');
  for (const [index, names] of levels.entries()) {
    for (const [position, name] of names.entries()) {
      if (nodeLevels.has(name)) fail(atIndex(atIndex(levelsSite, index), position), '图中节点名不能重复');
      nodeLevels.set(name, index);
    }
  }
  const edgesSite = atField(site, 'edges');
  for (const [index, [from, to]] of edges.entries()) {
    const edgeSite = atIndex(edgesSite, index);
    const fromLevel = nodeLevels.get(from);
    const toLevel = nodeLevels.get(to);
    if (fromLevel === undefined) fail(atIndex(edgeSite, 0), '来源节点不存在');
    if (toLevel === undefined) fail(atIndex(edgeSite, 1), '目标节点不存在');
    if (fromLevel >= toLevel) fail(atIndex(edgeSite, 1), '目标节点必须在来源节点下方');
  }
}

function checkTable({ columns, rows, columnAligns, emphasisColumn }: Extract<UINode, { type: 'Table' }>['props'], site: Site): void {
  for (const [index, row] of rows.entries()) {
    if (row.length !== columns.length) {
      fail(atIndex(atField(site, 'rows'), index), '每行的单元格数量必须与列标题数量一致', { code: 'validate.table-row-length' });
    }
  }
  if (columnAligns !== undefined && columnAligns.length !== columns.length) {
    fail(atField(site, 'columnAligns'), '对齐方式数量必须与列标题数量一致');
  }
  if (emphasisColumn !== undefined && emphasisColumn >= columns.length) {
    fail(atField(site, 'emphasisColumn'), columnIndexMessage);
  }
}

// 动态模板和实际节点复用来源约束。未求值的绑定可以占据来源，不能同时提供另一项。
export function checkComponentSource(
  type: UINode['type'], props: DataObject, site: Site, dynamic?: ReadonlySet<string>,
): void {
  const sources = componentMetadata[type].sources;
  if (!sources) return;
  const [first, second] = sources;
  const has = (key: string) => Object.hasOwn(props, key) || !!dynamic?.has(key);
  if (has(first) && has(second)) fail(atField(site, second), `只能提供 ${first} 或 ${second} 其中之一`);
  if (!has(first) && !has(second)) fail(atField(site, first), `必须提供 ${first} 或 ${second}`);
  if (type === 'Icon') {
    checkIconGeometry(props, site);
    if (dynamic?.has('fill') && !has('d')) fail(atField(site, 'fill'), '仅自绘路径允许填充');
  }
}

function checkComponentProps(node: UINode, site: Site, context: TreeContext, hasExplicitMax: boolean): void {
  const control = componentMetadata[node.type].control;
  const projected = control?.event === 'onChange' && context.projectedControls?.get(node.id)?.has(control.prop) === true;

  switch (node.type) {
    case 'Slider':
    case 'NumberInput':
    case 'Stepper': {
      const { min, max, value } = node.props;
      const step = node.type === 'Stepper' ? undefined : node.props.step;
      checkPositiveStep(step, site);
      checkNumericBounds(min, max, hasExplicitMax, site);
      const valueSite = atField(site, 'value');
      if (!projected) checkInRange(value, min, max, valueSite);
      if (step !== undefined) checkStepAlignment(min, max, value, step, site, valueSite, projected);
      context.numericRanges.set(node.id, { min, max });
      break;
    }
    case 'RangeSlider': {
      const { min, max, value, step } = node.props;
      checkPositiveStep(step, site);
      checkNumericBounds(min, max, hasExplicitMax, site);
      const valueSite = atField(site, 'value');
      for (const [index, endpoint] of value.entries()) {
        const itemSite = atIndex(valueSite, index);
        if (!projected) checkInRange(endpoint, min, max, itemSite);
        if (step !== undefined) checkStepAlignment(min, max, endpoint, step, site, itemSite, projected);
      }
      if (!projected && value[0] > value[1]) fail(valueSite, '区间端点须按从小到大排列');
      break;
    }
    case 'Link':
      checkHttpsLink(node.props.href, atField(site, 'href'));
      break;
    case 'Progress':
      checkInRange(node.props.value, 0, 100, atField(site, 'value'));
      break;
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox':
    case 'Tabs': {
      const { options, value } = node.props;
      if (!projected && !choiceOptions(options).some(option => option.value === value)) {
        fail(atField(site, 'value'), '当前值必须与一个选项匹配', { code: 'validate.choice-value' });
      }
      break;
    }
    case 'MultiSelect': {
      if (projected) break;
      const { options, value } = node.props;
      const allowed = new Set(choiceOptions(options).map(option => option.value));
      const selected = new Set<string>();
      const valueSite = atField(site, 'value');
      for (const [index, entry] of value.entries()) {
        if (!allowed.has(entry)) fail(atIndex(valueSite, index), '当前值必须与一个选项匹配', { code: 'validate.choice-value' });
        if (selected.has(entry)) fail(atIndex(valueSite, index), '已选值不能重复');
        selected.add(entry);
      }
      break;
    }
    case 'DatePicker': {
      const { min, max, value } = node.props;
      if (min !== undefined && max !== undefined && min > max) {
        fail(atField(site, 'max'), '最大日期不能早于最小日期');
      }
      if (!projected && min !== undefined && value < min) {
        fail(atField(site, 'value'), `当前日期不能早于最小日期 ${min}`, { code: 'validate.date-range' });
      }
      if (!projected && max !== undefined && value > max) {
        fail(atField(site, 'value'), `当前日期不能晚于最大日期 ${max}`, { code: 'validate.date-range' });
      }
      break;
    }
    case 'Table':
      checkTable(node.props, site);
      break;
    case 'BarChart':
    case 'AreaChart':
    case 'DonutChart':
    case 'LineChart': {
      const { labels, values } = node.props;
      checkSeries(values, labels.length, atField(site, 'values'));
      if (node.type === 'LineChart') {
        const { compareName, compareValues } = node.props;
        if (compareValues !== undefined) checkSeries(compareValues, labels.length, atField(site, 'compareValues'));
        if ((compareName === undefined) !== (compareValues === undefined)) {
          const missing = compareName === undefined ? 'compareName' : 'compareValues';
          fail(atField(site, missing), 'compareName 和 compareValues 必须同时提供');
        }
      }
      break;
    }
    case 'ScatterChart': {
      const { labels, xValues, yValues } = node.props;
      checkSeriesLength(xValues, labels.length, atField(site, 'xValues'));
      checkSeriesLength(yValues, labels.length, atField(site, 'yValues'));
      break;
    }
    case 'Diagram':
      checkDiagram(node.props, site);
      break;
    case 'GeoMap': {
      const { labels, latitudes, longitudes } = node.props;
      checkSeries(latitudes, labels.length, atField(site, 'latitudes'), [-90, 90]);
      checkSeries(longitudes, labels.length, atField(site, 'longitudes'), [-180, 180]);
      break;
    }
    case 'Value': {
      const { source, value, scale, offset } = node.props;
      if (source !== undefined) {
        const sourceSite = atField(site, 'source');
        context.valueSources.push({ source, scale, offset, site: sourceSite });
      } else {
        // checkComponentSource 已保证二者有且仅有一项。
        checkValueResult(value!, scale, offset, atField(site, 'value'));
      }
      break;
    }
  }
}

function readNode(input: unknown, path: string, context: TreeContext, depth: number): UINode {
  if (depth > maxDepth) fail({ path }, `节点层级不能超过 ${maxDepth} 层`);
  const data = readObject(input, { path });
  const id = readNonEmptyString(data.id, { path: `${path}.id` });
  const site = { path, nodeId: id };
  if (context.ids.has(id)) fail(atField(site, 'id'), '同一棵树中存在重复的节点 ID');
  context.ids.add(id);

  if (typeof data.type !== 'string' || !Object.hasOwn(componentMetadata, data.type)) {
    fail(atField(site, 'type'), '组件类型缺失或未知');
  }
  const type = data.type as UINode['type'];
  const { container } = componentMetadata[type];
  if (Object.hasOwn(data, 'children') && !container) {
    fail(atField(site, 'children'), `只有 ${containerTypes.join('、')} 可以包含子节点`);
  }
  checkFields(data, ['id', 'type', 'props', 'children'], site);
  const propSite = atField(site, 'props');
  const inputProps = readObject(data.props, propSite);
  const props = readProps(type, inputProps, propSite);
  checkComponentSource(type, props, propSite);
  // 字段计划保证组件属性类型，容器的必需子节点在返回前从普通数据读取。
  const node = { id, type, props } as UINode;
  checkComponentProps(node, propSite, context, Object.hasOwn(inputProps, 'max'));
  if (container) {
    const children = readChildren(data.children, site, context, depth);
    if (node.type === 'Tabs' && children.length !== node.props.options.length) {
      fail(atField(site, 'children'), '面板数必须与选项数一致', { code: 'validate.tab-panel-count' });
    }
    node.children = children;
  }
  return node;
}

export function validateTemplateTree(
  input: unknown, projectedControls?: ReadonlyMap<string, ReadonlySet<string>>,
): ValidationResult {
  try {
    const context: TreeContext = { ids: new Set(), numericRanges: new Map(), valueSources: [], projectedControls };
    const tree = readNode(input, '$', context, 1);
    checkValueSources(context);
    return { ok: true, tree };
  } catch (error) {
    if (error instanceof ValidationError) {
      return { ok: false, error: error.diagnostic };
    }
    throw error;
  }
}

export function validateTree(input: unknown): ValidationResult {
  return validateTemplateTree(input);
}
