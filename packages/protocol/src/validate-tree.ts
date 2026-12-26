import {
  alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities, disclosureVariants,
  dividerVariants, dividerWeights, gridColumns, headingLevels, iconNames, imageAspectRatios, imageAssets, imageFits,
  imageWidths, justifications, listMarkers, orientations, radii, sizes, spacing, surfaces, textColors, tones, weights,
  type Diagnostic, type UINode, type ValidationResult,
} from './types';
import { sliderStepAlignment } from './slider-step';

const maxDepth = 256;
const eventIdPattern = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const containerTypes = ['Box', 'Row', 'Grid', 'Card', 'List', 'Disclosure'] as const;

type Site = Omit<Diagnostic, 'message'>;
type DataObject = Record<string, unknown>;
type Descriptors = Record<PropertyKey, PropertyDescriptor | undefined>;
type NumericRange = { min: number; max: number };
type ValueSource = { source: string; scale: number; offset: number; site: Site };
type TreeContext = {
  ids: Set<string>;
  numericRanges: Map<string, NumericRange>;
  valueSources: ValueSource[];
};

class TreeValidationError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.message);
  }
}

function fail(site: Site, message: string): never {
  throw new TreeValidationError({ ...site, message });
}

function atField(site: Site, key: PropertyKey): Site {
  const name = String(key);
  if (typeof key === 'symbol') {
    return { ...site, path: `${site.path}[${name}]` };
  }
  const suffix = /^[A-Za-z_$][\w$]*$/u.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
  return { ...site, path: site.path + suffix };
}

function atIndex(site: Site, index: number): Site {
  return { ...site, path: `${site.path}[${index}]` };
}

function describe(value: unknown, site: Site, kind: 'object' | 'array'): Descriptors {
  const message = kind === 'array' ? '必须是普通数组' : '必须是普通对象';
  if (typeof value !== 'object' || value === null) {
    fail(site, message);
  }
  let descriptors: Descriptors | undefined;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    const isArray = Array.isArray(value);
    const matches = kind === 'array'
      ? isArray && prototype === Array.prototype
      : !isArray && (prototype === Object.prototype || prototype === null);
    if (matches) {
      descriptors = Object.getOwnPropertyDescriptors(value);
    }
  } catch {
    return fail(site, '无法读取数据属性');
  }
  if (descriptors === undefined) {
    fail(site, message);
  }
  return descriptors;
}

function dataValue(descriptor: PropertyDescriptor | undefined, site: Site): unknown {
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    fail(site, '必须是可枚举的数据属性');
  }
  return descriptor.value;
}

function readObject(value: unknown, site: Site): DataObject {
  const descriptors = describe(value, site, 'object');
  const id = Object.hasOwn(descriptors, 'id') && descriptors.id && Object.hasOwn(descriptors.id, 'value')
    ? descriptors.id.value
    : undefined;
  const fieldSite = site.nodeId === undefined && typeof id === 'string' && id.trim() !== ''
    ? { ...site, nodeId: id }
    : site;
  const data: DataObject = Object.create(null);
  for (const key of Reflect.ownKeys(descriptors)) {
    const property = atField(fieldSite, key);
    if (typeof key !== 'string') {
      fail(property, '字段名必须是字符串');
    }
    data[key] = dataValue(descriptors[key], property);
  }
  return data;
}

function readArray(value: unknown, site: Site): unknown[] {
  const descriptors = describe(value, site, 'array');
  const length: unknown = descriptors.length?.value;
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length >= 2 ** 32) {
    fail(site, '数组长度无效');
  }
  for (const key of Reflect.ownKeys(descriptors)) {
    if (key === 'length') {
      continue;
    }
    if (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length) {
      fail(atField(site, key), '数组只允许索引字段');
    }
  }
  const items: unknown[] = [];
  for (let index = 0; index < length; index++) {
    const itemSite = atIndex(site, index);
    if (!Object.hasOwn(descriptors, index)) {
      fail(itemSite, '数组不能有空位');
    }
    items.push(dataValue(descriptors[index], itemSite));
  }
  return items;
}

function checkFields(data: DataObject, allowed: readonly string[], site: Site): void {
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) {
      fail(atField(site, key), '未声明的字段');
    }
  }
}

function readString(value: unknown, site: Site): string {
  if (typeof value !== 'string') {
    fail(site, '必须是字符串');
  }
  return value;
}

function readOptionalString(props: DataObject, key: string, site: Site): string | undefined {
  return Object.hasOwn(props, key) ? readString(props[key], atField(site, key)) : undefined;
}

function readBoolean(value: unknown, site: Site): boolean {
  if (typeof value !== 'boolean') {
    fail(site, '必须是布尔值');
  }
  return value;
}

function readNonEmptyString(value: unknown, site: Site): string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(site, '必须是非空字符串');
  }
  return value;
}

function readEventId(value: unknown, site: Site): string {
  if (typeof value !== 'string' || !eventIdPattern.test(value)) {
    fail(site, '事件 ID 必须以英文字母开头，且只能包含英文字母、数字、连字符和下划线');
  }
  return value;
}

function readBooleanDefault(props: DataObject, key: string, site: Site): boolean {
  return Object.hasOwn(props, key) ? readBoolean(props[key], atField(site, key)) : false;
}

function readChangeProps(props: DataObject, site: Site) {
  return {
    label: readNonEmptyString(props.label, atField(site, 'label')),
    disabled: readBooleanDefault(props, 'disabled', site),
    onChange: readEventId(props.onChange, atField(site, 'onChange')),
  };
}

function readNumber(props: DataObject, key: string, site: Site, fallback?: number): number {
  if (fallback !== undefined && !Object.hasOwn(props, key)) {
    return fallback;
  }
  return readFiniteNumber(props[key], atField(site, key));
}

function readFiniteNumber(value: unknown, site: Site): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(site, '必须是有限数值');
  }
  return value;
}

function readSafeInteger(props: DataObject, key: string, site: Site, fallback?: number): number {
  const value = readNumber(props, key, site, fallback);
  if (!Number.isSafeInteger(value)) {
    fail(atField(site, key), '必须是安全整数');
  }
  return value;
}

function readChoice<Choice extends string | number>(value: unknown, choices: readonly Choice[], site: Site): Choice {
  const choice = choices.find((allowed) => allowed === value);
  if (choice === undefined) {
    fail(site, `必须是 ${choices.join(' 或 ')} 中的一项`);
  }
  return choice;
}

function choice<Choice extends string | number>(choices: readonly Choice[]) {
  return (value: unknown, site: Site): Choice => readChoice(value, choices, site);
}

type PropertyReaders = Record<string, (value: unknown, site: Site) => unknown>;

function readOptionalProps<Readers extends PropertyReaders>(
  props: DataObject, baseFields: readonly string[], site: Site, readers: Readers,
): { [Key in keyof Readers]?: ReturnType<Readers[Key]> } {
  checkFields(props, [...baseFields, ...Object.keys(readers)], site);
  const entries = Object.entries(readers)
    .filter(([key]) => Object.hasOwn(props, key))
    .map(([key, reader]) => [key, reader(props[key], atField(site, key))] as const);
  return Object.fromEntries(entries) as { [Key in keyof Readers]?: ReturnType<Readers[Key]> };
}

const size = choice(sizes);
const align = choice(alignments);
const weight = choice(weights);
const radius = choice(radii);
const tone = choice(tones);
const density = choice(densities);
const spacingChoice = choice(spacing);
const layout = { padding: spacingChoice, gap: spacingChoice };

function readTextareaRows(value: unknown, site: Site): number {
  const rows = readFiniteNumber(value, site);
  if (!Number.isInteger(rows) || rows < 2 || rows > 12) {
    fail(site, '必须是 2 到 12 之间的整数');
  }
  return rows;
}

function readStep(value: unknown, site: Site): number {
  const step = readFiniteNumber(value, site);
  if (step <= 0) {
    fail(site, '步长必须大于 0');
  }
  return step;
}

function readOptionalChoice<Choice extends string>(
  props: DataObject, key: string, choices: readonly Choice[], site: Site,
): Choice | undefined {
  return Object.hasOwn(props, key) ? readChoice(props[key], choices, atField(site, key)) : undefined;
}

function readOptions(value: unknown, site: Site): string[] {
  const items = readArray(value, site);
  if (items.length === 0) {
    fail(site, '选项数组至少要有一项');
  }
  const options = new Set<string>();
  for (const [index, item] of items.entries()) {
    const itemSite = atIndex(site, index);
    const option = readNonEmptyString(item, itemSite);
    if (options.has(option)) {
      fail(itemSite, '选项不能重复');
    }
    options.add(option);
  }
  return [...options];
}

function checkValueResult(value: number, scale: number, offset: number, site: Site): void {
  if (!Number.isFinite(value * scale + offset)) {
    fail(site, '换算结果必须是有限数值');
  }
}

function checkValueSources({ ids, numericRanges, valueSources }: TreeContext): void {
  for (const { source, scale, offset, site } of valueSources) {
    if (!ids.has(source)) {
      fail(site, '引用的节点不存在');
    }
    const range = numericRanges.get(source);
    if (range === undefined) {
      fail(site, '必须引用同一棵树中的 Slider 或 Stepper 节点');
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

function readLabels(value: unknown, site: Site): string[] {
  const labels = readArray(value, site);
  if (labels.length === 0) {
    fail(site, '数组至少要有一项');
  }
  return labels.map((label, index) => readNonEmptyString(label, atIndex(site, index)));
}

function readNode(input: unknown, path: string, context: TreeContext, depth: number): UINode {
  if (depth > maxDepth) {
    fail({ path }, `节点层级不能超过 ${maxDepth} 层`);
  }
  const data = readObject(input, { path });
  const id = readNonEmptyString(data.id, { path: `${path}.id` });
  const site = { path, nodeId: id };
  if (context.ids.has(id)) {
    fail(atField(site, 'id'), '同一棵树中存在重复的节点 ID');
  }
  context.ids.add(id);

  const type = componentTypes.find((allowed) => allowed === data.type);
  if (type === undefined) {
    fail(atField(site, 'type'), '组件类型缺失或未知');
  }
  if (Object.hasOwn(data, 'children') && !containerTypes.some((containerType) => containerType === type)) {
    fail(atField(site, 'children'), `只有 ${containerTypes.join('、')} 可以包含子节点`);
  }
  checkFields(data, ['id', 'type', 'props', 'children'], site);
  const propSite = atField(site, 'props');
  const props = readObject(data.props, propSite);

  switch (type) {
    case 'Box':
    case 'Row':
    case 'Card':
    case 'Grid': {
      const layoutProps = type === 'Grid'
        ? readOptionalProps(props, [], propSite, { ...layout, columns: choice(gridColumns) })
        : type === 'Row'
          ? readOptionalProps(props, [], propSite, { ...layout, align, justify: choice(justifications), wrap: readBoolean })
          : readOptionalProps(props, [], propSite, { ...layout, align, radius, surface: choice(surfaces), border: readBoolean });
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: layoutProps, children };
    }
    case 'List': {
      const style = readOptionalProps(props, ['ordered'], propSite, { density, marker: choice(listMarkers) });
      const ordered = readBooleanDefault(props, 'ordered', propSite);
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { ordered, ...style }, children };
    }
    case 'Disclosure': {
      const style = readOptionalProps(props, ['label', 'defaultOpen'], propSite, { variant: choice(disclosureVariants), size });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const defaultOpen = readBooleanDefault(props, 'defaultOpen', propSite);
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { label, defaultOpen, ...style }, children };
    }
    case 'Text': {
      const style = readOptionalProps(props, ['content'], propSite, { color: choice(textColors), size, weight, align });
      const content = readString(props.content, atField(propSite, 'content'));
      return { id, type, props: { content, ...style } };
    }
    case 'Markdown':
    case 'Heading': {
      const style = type === 'Heading'
        ? readOptionalProps(props, ['content'], propSite, { level: choice(headingLevels), align })
        : readOptionalProps(props, ['content'], propSite, { density });
      const content = readString(props.content, atField(propSite, 'content'));
      return { id, type, props: { content, ...style } };
    }
    case 'Slider':
    case 'Stepper': {
      const baseFields = ['label', 'value', 'min', 'max', 'disabled', 'onChange'];
      const extras = type === 'Slider'
        ? readOptionalProps(props, baseFields, propSite, { size, tone, step: readStep })
        : readOptionalProps(props, baseFields, propSite, { size });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const readRangeNumber = type === 'Stepper' ? readSafeInteger : readNumber;
      const value = readRangeNumber(props, 'value', propSite);
      const min = readRangeNumber(props, 'min', propSite, 0);
      const max = readRangeNumber(props, 'max', propSite, 100);
      if (min >= max) {
        const bound = Object.hasOwn(props, 'max') ? 'max' : 'min';
        fail(atField(propSite, bound), '最小值必须小于最大值');
      }
      if (value < min || value > max) {
        fail(atField(propSite, 'value'), `当前值必须在 ${min} 到 ${max} 之间`);
      }
      if ('step' in extras && typeof extras.step === 'number') {
        const aligned = sliderStepAlignment(min, max, value, extras.step);
        if (!aligned.max) {
          fail(atField(propSite, 'max'), '最大值必须能从最小值按步长到达');
        }
        if (!aligned.value) {
          fail(atField(propSite, 'value'), '当前值必须能从最小值按步长到达');
        }
      }
      const disabled = readBooleanDefault(props, 'disabled', propSite);
      const onChange = readEventId(props.onChange, atField(propSite, 'onChange'));
      context.numericRanges.set(id, { min, max });
      return { id, type, props: { label, value, min, max, disabled, onChange, ...extras } };
    }
    case 'Button': {
      const style = readOptionalProps(props, ['label', 'disabled', 'onClick'], propSite, {
        size, variant: choice(buttonVariants), icon: choice(iconNames), fullWidth: readBoolean,
      });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const disabled = readBooleanDefault(props, 'disabled', propSite);
      const onClick = readEventId(props.onClick, atField(propSite, 'onClick'));
      return { id, type, props: { label, disabled, onClick, ...style } };
    }
    case 'Divider': {
      const style = readOptionalProps(props, [], propSite, { variant: choice(dividerVariants), weight: choice(dividerWeights) });
      return { id, type, props: style };
    }
    case 'Progress': {
      const style = readOptionalProps(props, ['label', 'value'], propSite, { size, tone });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const value = readNumber(props, 'value', propSite);
      if (value < 0 || value > 100) {
        fail(atField(propSite, 'value'), '当前值必须在 0 到 100 之间');
      }
      return { id, type, props: { label, value, ...style } };
    }
    case 'Input':
    case 'Textarea': {
      const baseFields = ['label', 'value', 'placeholder', 'disabled', 'onChange'];
      const style = type === 'Textarea'
        ? readOptionalProps(props, baseFields, propSite, { size, rows: readTextareaRows })
        : readOptionalProps(props, baseFields, propSite, { size });
      const common = readChangeProps(props, propSite);
      const value = readString(props.value, atField(propSite, 'value'));
      const placeholder = readOptionalString(props, 'placeholder', propSite);
      return { id, type, props: { ...common, value, ...style, ...(placeholder === undefined ? {} : { placeholder }) } };
    }
    case 'Checkbox':
    case 'Switch': {
      const style = readOptionalProps(props, ['label', 'checked', 'disabled', 'onChange'], propSite, { size });
      const common = readChangeProps(props, propSite);
      const checked = readBoolean(props.checked, atField(propSite, 'checked'));
      return { id, type, props: { ...common, checked, ...style } };
    }
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl': {
      const baseFields = ['label', 'value', 'options', 'disabled', 'onChange'];
      const style = type === 'RadioGroup'
        ? readOptionalProps(props, baseFields, propSite, { size, orientation: choice(orientations) })
        : type === 'SegmentedControl'
          ? readOptionalProps(props, baseFields, propSite, { size, fullWidth: readBoolean })
          : readOptionalProps(props, baseFields, propSite, { size });
      const common = readChangeProps(props, propSite);
      const valueSite = atField(propSite, 'value');
      const value = readString(props.value, valueSite);
      const options = readOptions(props.options, atField(propSite, 'options'));
      if (!options.includes(value)) {
        fail(valueSite, '当前值必须与一个选项匹配');
      }
      return { id, type, props: { ...common, value, options, ...style } };
    }
    case 'Image': {
      const style = readOptionalProps(props, ['asset', 'alt', 'aspectRatio', 'fit'], propSite, { radius, width: choice(imageWidths) });
      const asset = readChoice(props.asset, imageAssets, atField(propSite, 'asset'));
      const alt = readString(props.alt, atField(propSite, 'alt'));
      const aspectRatio = readOptionalChoice(props, 'aspectRatio', imageAspectRatios, propSite) ?? '16:9';
      const fit = readOptionalChoice(props, 'fit', imageFits, propSite) ?? 'cover';
      return { id, type, props: { asset, alt, aspectRatio, fit, ...style } };
    }
    case 'Icon': {
      const style = readOptionalProps(props, ['name', 'label'], propSite, { size, color: choice(textColors) });
      const name = readChoice(props.name, iconNames, atField(propSite, 'name'));
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      return { id, type, props: { name, label, ...style } };
    }
    case 'Avatar': {
      const style = readOptionalProps(props, ['name'], propSite, { size, shape: choice(avatarShapes) });
      const name = readNonEmptyString(props.name, atField(propSite, 'name'));
      return { id, type, props: { name, ...style } };
    }
    case 'Badge': {
      const style = readOptionalProps(props, ['content', 'tone'], propSite, { size, variant: choice(badgeVariants) });
      const content = readString(props.content, atField(propSite, 'content'));
      const tone = readOptionalChoice(props, 'tone', badgeTones, propSite) ?? 'neutral';
      return { id, type, props: { content, tone, ...style } };
    }
    case 'CodeBlock': {
      const style = readOptionalProps(props, ['code', 'language'], propSite, { wrap: readBoolean, size });
      const code = readString(props.code, atField(propSite, 'code'));
      const language = readOptionalString(props, 'language', propSite);
      return { id, type, props: { code, ...style, ...(language === undefined ? {} : { language }) } };
    }
    case 'Table': {
      const style = readOptionalProps(props, ['caption', 'columns', 'rows'], propSite, { density, striped: readBoolean, align });
      const caption = readNonEmptyString(props.caption, atField(propSite, 'caption'));
      const columns = readLabels(props.columns, atField(propSite, 'columns'));
      const rowsSite = atField(propSite, 'rows');
      const rows = readArray(props.rows, rowsSite).map((row, rowIndex) => {
        const rowSite = atIndex(rowsSite, rowIndex);
        const cells = readArray(row, rowSite);
        if (cells.length !== columns.length) {
          fail(rowSite, '每行的单元格数量必须与列标题数量一致');
        }
        return cells.map((cell, index) => readString(cell, atIndex(rowSite, index)));
      });
      return { id, type, props: { caption, columns, rows, ...style } };
    }
    case 'BarChart':
    case 'LineChart': {
      const style = readOptionalProps(props, ['label', 'labels', 'values', 'unit'], propSite, { tone, showGrid: readBoolean });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const labels = readLabels(props.labels, atField(propSite, 'labels'));
      const valuesSite = atField(propSite, 'values');
      const items = readArray(props.values, valuesSite);
      if (items.length !== labels.length) {
        fail(valuesSite, '数值的数量必须与数据标签一致');
      }
      const values = items.map((item, index) => {
        const itemSite = atIndex(valuesSite, index);
        const value = readFiniteNumber(item, itemSite);
        if (value < 0) {
          fail(itemSite, '必须是非负数值');
        }
        return value;
      });
      const unit = readOptionalString(props, 'unit', propSite);
      return { id, type, props: { label, labels, values, ...style, ...(unit === undefined ? {} : { unit }) } };
    }
    case 'Value': {
      const style = readOptionalProps(props, ['value', 'source', 'scale', 'offset', 'unit', 'precision'], propSite, { size, weight });
      const scale = readNumber(props, 'scale', propSite, 1);
      const offset = readNumber(props, 'offset', propSite, 0);
      const precision = readNumber(props, 'precision', propSite, 2);
      if (!Number.isInteger(precision) || precision < 0 || precision > 6) {
        fail(atField(propSite, 'precision'), '必须是 0 到 6 之间的整数');
      }
      const unit = readOptionalString(props, 'unit', propSite);
      const result = { scale, offset, precision, ...style, ...(unit === undefined ? {} : { unit }) };
      if (Object.hasOwn(props, 'source')) {
        const sourceSite = atField(propSite, 'source');
        if (Object.hasOwn(props, 'value')) {
          fail(sourceSite, '只能提供 value 或 source 其中之一');
        }
        const source = readNonEmptyString(props.source, sourceSite);
        context.valueSources.push({ source, scale, offset, site: sourceSite });
        return { id, type, props: { ...result, source } };
      }
      const valueSite = atField(propSite, 'value');
      if (!Object.hasOwn(props, 'value')) {
        fail(valueSite, '必须提供 value 或 source');
      }
      const value = readNumber(props, 'value', propSite);
      checkValueResult(value, scale, offset, valueSite);
      return { id, type, props: { ...result, value } };
    }
  }
}

export function validateTree(input: unknown): ValidationResult {
  try {
    const context: TreeContext = { ids: new Set(), numericRanges: new Map(), valueSources: [] };
    const tree = readNode(input, '$', context, 1);
    checkValueSources(context);
    return { ok: true, tree };
  } catch (error) {
    if (error instanceof TreeValidationError) {
      return { ok: false, error: error.diagnostic };
    }
    throw error;
  }
}
