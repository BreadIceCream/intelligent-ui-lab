import { isCalendarDate } from './calendar-date';
import { choiceOptions, readChoiceOptions } from './choice-options';
import { componentMetadata } from './component-metadata';
import {
  alertTones, alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities, disclosureVariants,
  dividerVariants, dividerWeights, gridColumns, headingLevels, iconNames, imageAspectRatios, imageAssets, imageFits,
  imageLoadings, imageWidths, justifications, linkVariants, listMarkers, orientations, placements, progressTones, radii,
  sizes, skeletonLines, spacing, stackDirections, surfaces, tabVariants, textColors, tones, valueTones, weights,
  type UINode, type ValidationResult,
} from './types';
import { sliderStepAlignment } from './slider-step';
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

function readOptionalString(props: DataObject, key: string, site: Site): string | undefined {
  return Object.hasOwn(props, key) ? readString(props[key], atField(site, key)) : undefined;
}

function readBoolean(value: unknown, site: Site): boolean {
  if (typeof value !== 'boolean') {
    fail(site, '必须是布尔值');
  }
  return value;
}

function readChangeProps(props: DataObject, site: Site) {
  return {
    label: readNonEmptyString(props.label, atField(site, 'label')),
    disabled: readBoolean(props.disabled, atField(site, 'disabled')),
    onChange: readEventId(props.onChange, atField(site, 'onChange')),
  };
}

function readNumber(props: DataObject, key: string, site: Site): number {
  return readFiniteNumber(props[key], atField(site, key));
}

function readFiniteNumber(value: unknown, site: Site): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(site, '必须是有限数值');
  }
  return value;
}

function readSafeInteger(props: DataObject, key: string, site: Site): number {
  const value = readNumber(props, key, site);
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
  props: DataObject, site: Site, readers: Readers,
): { [Key in keyof Readers]?: ReturnType<Readers[Key]> } {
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

function readSingleChoice(props: DataObject, site: Site, projected: boolean) {
  const valueSite = atField(site, 'value');
  const value = readString(props.value, valueSite);
  const options = readChoiceOptions(props.options, atField(site, 'options'));
  if (!projected && !choiceOptions(options).some(option => option.value === value)) {
    fail(valueSite, '当前值必须与一个选项匹配');
  }
  return { value, options };
}

function checkNumericBounds(min: number, max: number, hasExplicitMax: boolean, site: Site): void {
  if (min >= max) fail(atField(site, hasExplicitMax ? 'max' : 'min'), '最小值必须小于最大值');
}

function checkInRange(value: number, min: number, max: number, site: Site): void {
  if (value < min || value > max) fail(site, `当前值必须在 ${min} 到 ${max} 之间`);
}

function checkStepAlignment(min: number, max: number, value: number, step: number, site: Site, valueSite: Site, projected: boolean): void {
  const aligned = sliderStepAlignment(min, max, value, step);
  if (!aligned.max) fail(atField(site, 'max'), '最大值必须能从最小值按步长到达');
  if (!projected && !aligned.value) fail(valueSite, '当前值必须能从最小值按步长到达');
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

function readLabels(value: unknown, site: Site): string[] {
  const labels = readArray(value, site);
  if (labels.length === 0) {
    fail(site, '数组至少要有一项');
  }
  return labels.map((label, index) => readNonEmptyString(label, atIndex(site, index)));
}

function readDate(value: unknown, site: Site): string {
  if (!isCalendarDate(value)) {
    fail(site, '必须是 0001–9999 年内格式为 YYYY-MM-DD 的有效公历日期');
  }
  return value;
}

export function readHttpsLink(value: unknown, site: Site): string {
  const href = readString(value, site);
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
  return href;
}

function readSeries(input: unknown, site: Site, length: number, bounds?: [number, number]): number[] {
  const items = readArray(input, site);
  if (items.length !== length) {
    fail(site, '数值的数量必须与数据标签一致');
  }
  const [min, max] = bounds ?? [0, Infinity];
  return items.map((item, index) => {
    const itemSite = atIndex(site, index);
    const value = readFiniteNumber(item, itemSite);
    if (value < min || value > max) {
      fail(itemSite, bounds ? `必须是 ${min} 到 ${max} 之间的数值` : '必须是非负数值');
    }
    return value;
  });
}

function readDiagram(props: DataObject, site: Site) {
  const levelsSite = atField(site, 'levels');
  const rows = readArray(props.levels, levelsSite);
  if (rows.length === 0) fail(levelsSite, '至少要有一层节点');
  const nodeLevels = new Map<string, number>();
  const levels = rows.map((row, index) => {
    const rowSite = atIndex(levelsSite, index);
    const names = readLabels(row, rowSite);
    for (const [position, name] of names.entries()) {
      if (nodeLevels.has(name)) fail(atIndex(rowSite, position), '图中节点名不能重复');
      nodeLevels.set(name, index);
    }
    return names;
  });

  const edgesSite = atField(site, 'edges');
  const edges = readArray(props.edges, edgesSite).map((item, index) => {
    const edgeSite = atIndex(edgesSite, index);
    const edge = readArray(item, edgeSite);
    if (edge.length !== 2) fail(edgeSite, '每条边必须包含来源和目标两个节点名');
    const fromSite = atIndex(edgeSite, 0);
    const toSite = atIndex(edgeSite, 1);
    const from = readNonEmptyString(edge[0], fromSite);
    const to = readNonEmptyString(edge[1], toSite);
    const fromLevel = nodeLevels.get(from);
    const toLevel = nodeLevels.get(to);
    if (fromLevel === undefined) fail(fromSite, '来源节点不存在');
    if (toLevel === undefined) fail(toSite, '目标节点不存在');
    if (fromLevel >= toLevel) fail(toSite, '目标节点必须在来源节点下方');
    return [from, to];
  });
  return { levels, edges };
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
  const hasExplicitMax = Object.hasOwn(props, 'max');
  const { fields, control } = componentMetadata[type];
  const projected = control?.event === 'onChange' && context.projectedControls?.get(id)?.has(control.prop) === true;
  checkFields(props, Object.keys(fields), propSite);
  for (const [key, field] of Object.entries(fields)) {
    if (!Object.hasOwn(props, key) && field.defaultValue !== undefined) props[key] = field.defaultValue;
  }

  switch (type) {
    case 'Stack': {
      const style = readOptionalProps(props, propSite, { ...layout, align, justify: choice(justifications), wrap: readBoolean });
      const direction = readChoice(props.direction, stackDirections, atField(propSite, 'direction'));
      return { id, type, props: { ...style, direction }, children: readChildren(data.children, site, context, depth) };
    }
    case 'Spacer': {
      const style = readOptionalProps(props, propSite, { size, orientation: choice(orientations), grow: readBoolean });
      return { id, type, props: style };
    }
    case 'ScrollArea': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const height = size(props.height, atField(propSite, 'height'));
      return { id, type, props: { label, height }, children: readChildren(data.children, site, context, depth) };
    }
    case 'AspectRatio': {
      const ratio = readChoice(props.ratio, imageAspectRatios, atField(propSite, 'ratio'));
      return { id, type, props: { ratio }, children: readChildren(data.children, site, context, depth) };
    }
    case 'Popover': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const style = readOptionalProps(props, propSite, { title: readNonEmptyString, placement: choice(placements) });
      return { id, type, props: { label, ...style }, children: readChildren(data.children, site, context, depth) };
    }
    case 'Dialog': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const title = readNonEmptyString(props.title, atField(propSite, 'title'));
      const style = readOptionalProps(props, propSite, { description: readString, size });
      return { id, type, props: { label, title, ...style }, children: readChildren(data.children, site, context, depth) };
    }
    case 'Tooltip': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const content = readString(props.content, atField(propSite, 'content'));
      const style = readOptionalProps(props, propSite, { placement: choice(placements) });
      return { id, type, props: { label, content, ...style } };
    }
    case 'Spinner': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const style = readOptionalProps(props, propSite, { size, tone });
      return { id, type, props: { label, ...style } };
    }
    case 'Skeleton': {
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const style = readOptionalProps(props, propSite, { lines: choice(skeletonLines), size, animate: readBoolean });
      return { id, type, props: { label, ...style } };
    }
    case 'Alert': {
      const content = readString(props.content, atField(propSite, 'content'));
      const style = readOptionalProps(props, propSite, { title: readNonEmptyString, tone: choice(alertTones) });
      return { id, type, props: { content, ...style } };
    }
    case 'Box':
    case 'Row':
    case 'Card':
    case 'Grid': {
      const layoutProps = type === 'Grid'
        ? readOptionalProps(props, propSite, { ...layout, columns: choice(gridColumns) })
        : type === 'Row'
          ? readOptionalProps(props, propSite, { ...layout, align, justify: choice(justifications), wrap: readBoolean })
          : readOptionalProps(props, propSite, { ...layout, align, radius, surface: choice(surfaces), border: readBoolean });
      const children = readChildren(data.children, site, context, depth);
      const titledProps = type === 'Card' ? readOptionalProps(props, propSite, { title: readNonEmptyString }) : {};
      return { id, type, props: { ...layoutProps, ...titledProps }, children };
    }
    case 'List': {
      const style = readOptionalProps(props, propSite, { density, marker: choice(listMarkers) });
      const ordered = readBoolean(props.ordered, atField(propSite, 'ordered'));
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { ordered, ...style }, children };
    }
    case 'Disclosure': {
      const style = readOptionalProps(props, propSite, { variant: choice(disclosureVariants), size });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const defaultOpen = readBoolean(props.defaultOpen, atField(propSite, 'defaultOpen'));
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { label, defaultOpen, ...style }, children };
    }
    case 'Show': {
      const when = readBoolean(props.when, atField(propSite, 'when'));
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { when }, children };
    }
    case 'Carousel': {
      const style = readOptionalProps(props, propSite, { columns: choice(gridColumns), gap: spacingChoice });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const children = readChildren(data.children, site, context, depth);
      return { id, type, props: { label, ...style }, children };
    }
    case 'Text': {
      const style = readOptionalProps(props, propSite, { color: choice(textColors), size, weight, align });
      const content = readString(props.content, atField(propSite, 'content'));
      return { id, type, props: { content, ...style } };
    }
    case 'Markdown':
    case 'Heading': {
      const style = type === 'Heading'
        ? readOptionalProps(props, propSite, { level: choice(headingLevels), align })
        : readOptionalProps(props, propSite, { density });
      const content = readString(props.content, atField(propSite, 'content'));
      return { id, type, props: { content, ...style } };
    }
    case 'Slider':
    case 'NumberInput':
    case 'Stepper': {
      const extras = type === 'Slider'
        ? readOptionalProps(props, propSite, {
          size, tone, step: readStep, prefix: readString, unit: readString, showBounds: readBoolean,
        })
        : type === 'NumberInput'
          ? readOptionalProps(props, propSite, { size, step: readStep, prefix: readString, unit: readString })
          : readOptionalProps(props, propSite, { size });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const readRangeNumber = type === 'Stepper' ? readSafeInteger : readNumber;
      const value = readRangeNumber(props, 'value', propSite);
      const min = readRangeNumber(props, 'min', propSite);
      const max = readRangeNumber(props, 'max', propSite);
      checkNumericBounds(min, max, hasExplicitMax, propSite);
      const valueSite = atField(propSite, 'value');
      if (!projected) checkInRange(value, min, max, valueSite);
      if ('step' in extras && typeof extras.step === 'number') {
        checkStepAlignment(min, max, value, extras.step, propSite, valueSite, projected);
      }
      const disabled = readBoolean(props.disabled, atField(propSite, 'disabled'));
      const onChange = readEventId(props.onChange, atField(propSite, 'onChange'));
      context.numericRanges.set(id, { min, max });
      return { id, type, props: { label, value, min, max, disabled, onChange, ...extras } };
    }
    case 'RangeSlider': {
      const common = readChangeProps(props, propSite);
      const extras = readOptionalProps(props, propSite, { size, tone, step: readStep, prefix: readString, unit: readString, showBounds: readBoolean });
      const min = readNumber(props, 'min', propSite);
      const max = readNumber(props, 'max', propSite);
      checkNumericBounds(min, max, hasExplicitMax, propSite);
      const valueSite = atField(propSite, 'value');
      const items = readArray(props.value, valueSite);
      if (items.length !== 2) fail(valueSite, '区间必须有两个端点');
      const value = items.map((item, index) => {
        const itemSite = atIndex(valueSite, index);
        const endpoint = readFiniteNumber(item, itemSite);
        if (!projected) checkInRange(endpoint, min, max, itemSite);
        if (extras.step !== undefined) checkStepAlignment(min, max, endpoint, extras.step, propSite, itemSite, projected);
        return endpoint;
      });
      if (!projected && value[0] > value[1]) fail(valueSite, '区间端点须按从小到大排列');
      return { id, type, props: { ...common, min, max, value, ...extras } };
    }
    case 'Button': {
      const style = readOptionalProps(props, propSite, {
        size, variant: choice(buttonVariants), icon: choice(iconNames), fullWidth: readBoolean,
      });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const disabled = readBoolean(props.disabled, atField(propSite, 'disabled'));
      const onClick = readEventId(props.onClick, atField(propSite, 'onClick'));
      return { id, type, props: { label, disabled, onClick, ...style } };
    }
    case 'CopyButton': {
      const style = readOptionalProps(props, propSite, {
        label: readNonEmptyString, size, variant: choice(buttonVariants), icon: choice(iconNames), disabled: readBoolean,
      });
      const text = readString(props.text, atField(propSite, 'text'));
      return { id, type, props: { text, ...style } };
    }
    case 'Link': {
      const style = readOptionalProps(props, propSite, { size, variant: choice(linkVariants) });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const href = readHttpsLink(props.href, atField(propSite, 'href'));
      return { id, type, props: { label, href, ...style } };
    }
    case 'Divider': {
      const style = readOptionalProps(props, propSite, { variant: choice(dividerVariants), weight: choice(dividerWeights) });
      return { id, type, props: style };
    }
    case 'Progress': {
      const style = readOptionalProps(props, propSite, { size, tone: choice(progressTones), showLabel: readBoolean });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const value = readNumber(props, 'value', propSite);
      if (value < 0 || value > 100) {
        fail(atField(propSite, 'value'), '当前值必须在 0 到 100 之间');
      }
      return { id, type, props: { label, value, ...style } };
    }
    case 'Input':
    case 'Textarea': {
      const style = type === 'Textarea'
        ? readOptionalProps(props, propSite, { size, rows: readTextareaRows, monospace: readBoolean })
        : readOptionalProps(props, propSite, { size });
      const common = readChangeProps(props, propSite);
      const value = readString(props.value, atField(propSite, 'value'));
      const placeholder = readOptionalString(props, 'placeholder', propSite);
      return { id, type, props: { ...common, value, ...style, ...(placeholder === undefined ? {} : { placeholder }) } };
    }
    case 'Checkbox':
    case 'Switch': {
      const style = type === 'Checkbox'
        ? readOptionalProps(props, propSite, { size, description: readString, strikeThrough: readBoolean })
        : readOptionalProps(props, propSite, { size });
      const common = readChangeProps(props, propSite);
      const checked = readBoolean(props.checked, atField(propSite, 'checked'));
      return { id, type, props: { ...common, checked, ...style } };
    }
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox': {
      const style = type === 'RadioGroup'
        ? readOptionalProps(props, propSite, { size, orientation: choice(orientations) })
        : type === 'SegmentedControl'
          ? readOptionalProps(props, propSite, { size, fullWidth: readBoolean })
          : type === 'Combobox'
            ? readOptionalProps(props, propSite, { size, placeholder: readString })
            : readOptionalProps(props, propSite, { size });
      const common = readChangeProps(props, propSite);
      return { id, type, props: { ...common, ...readSingleChoice(props, propSite, projected), ...style } };
    }
    case 'MultiSelect': {
      const common = readChangeProps(props, propSite);
      const style = readOptionalProps(props, propSite, { size, placeholder: readString });
      const options = readChoiceOptions(props.options, atField(propSite, 'options'));
      const allowed = new Set(choiceOptions(options).map(option => option.value));
      const selected = new Set<string>();
      const valueSite = atField(propSite, 'value');
      const value = readArray(props.value, valueSite).map((item, index) => {
        const itemSite = atIndex(valueSite, index);
        const entry = readString(item, itemSite);
        if (!projected && !allowed.has(entry)) fail(itemSite, '当前值必须与一个选项匹配');
        if (!projected && selected.has(entry)) fail(itemSite, '已选值不能重复');
        selected.add(entry);
        return entry;
      });
      return { id, type, props: { ...common, value, options, ...style } };
    }
    case 'Tabs': {
      const common = readChangeProps(props, propSite);
      const style = readOptionalProps(props, propSite, { size, variant: choice(tabVariants) });
      const selection = readSingleChoice(props, propSite, projected);
      const children = readChildren(data.children, site, context, depth);
      if (children.length !== selection.options.length) fail(atField(site, 'children'), '面板数必须与选项数一致');
      return { id, type, props: { ...common, ...selection, ...style }, children };
    }
    case 'DatePicker': {
      const style = readOptionalProps(props, propSite, { size, min: readDate, max: readDate });
      const common = readChangeProps(props, propSite);
      const valueSite = atField(propSite, 'value');
      const value = readDate(props.value, valueSite);
      const { min, max } = style;
      if (min !== undefined && max !== undefined && min > max) {
        fail(atField(propSite, 'max'), '最大日期不能早于最小日期');
      }
      if (!projected && min !== undefined && value < min) fail(valueSite, `当前日期不能早于最小日期 ${min}`);
      if (!projected && max !== undefined && value > max) fail(valueSite, `当前日期不能晚于最大日期 ${max}`);
      return { id, type, props: { ...common, value, ...style } };
    }
    case 'Image': {
      const style = readOptionalProps(props, propSite, { radius, width: choice(imageWidths), loading: choice(imageLoadings) });
      const asset = readChoice(props.asset, imageAssets, atField(propSite, 'asset'));
      const alt = readString(props.alt, atField(propSite, 'alt'));
      const aspectRatio = readChoice(props.aspectRatio, imageAspectRatios, atField(propSite, 'aspectRatio'));
      const fit = readChoice(props.fit, imageFits, atField(propSite, 'fit'));
      return { id, type, props: { asset, alt, aspectRatio, fit, ...style } };
    }
    case 'Icon': {
      const style = readOptionalProps(props, propSite, { size, color: choice(textColors), tile: readBoolean });
      const name = readChoice(props.name, iconNames, atField(propSite, 'name'));
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      return { id, type, props: { name, label, ...style } };
    }
    case 'Avatar': {
      const style = readOptionalProps(props, propSite, { size, shape: choice(avatarShapes) });
      const name = readNonEmptyString(props.name, atField(propSite, 'name'));
      return { id, type, props: { name, ...style } };
    }
    case 'Badge': {
      const style = readOptionalProps(props, propSite, { size, variant: choice(badgeVariants), dot: readBoolean });
      const content = readString(props.content, atField(propSite, 'content'));
      const tone = readChoice(props.tone, badgeTones, atField(propSite, 'tone'));
      return { id, type, props: { content, tone, ...style } };
    }
    case 'CodeBlock': {
      const style = readOptionalProps(props, propSite, { wrap: readBoolean, size });
      const code = readString(props.code, atField(propSite, 'code'));
      const language = readOptionalString(props, 'language', propSite);
      return { id, type, props: { code, ...style, ...(language === undefined ? {} : { language }) } };
    }
    case 'Formula': {
      const style = readOptionalProps(props, propSite, { size, inline: readBoolean });
      const expression = readString(props.expression, atField(propSite, 'expression'));
      return { id, type, props: { expression, ...style } };
    }
    case 'Table': {
      const style = readOptionalProps(props, propSite, { density, striped: readBoolean, sortable: readBoolean, align });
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
      const columnStyle = readOptionalProps(props, propSite, {
        columnAligns(value, site) {
          const items = readArray(value, site);
          if (items.length !== columns.length) fail(site, '对齐方式数量必须与列标题数量一致');
          return items.map((item, index) => align(item, atIndex(site, index)));
        },
        emphasisColumn(value, site) {
          const index = readFiniteNumber(value, site);
          if (!Number.isInteger(index) || index < 0 || index >= columns.length) fail(site, '必须是从 0 起的有效列索引');
          return index;
        },
      });
      return { id, type, props: { caption, columns, rows, ...style, ...columnStyle } };
    }
    case 'BarChart':
    case 'AreaChart':
    case 'DonutChart':
    case 'LineChart': {
      const style = type === 'DonutChart'
        ? readOptionalProps(props, propSite, { size, unit: readString })
        : readOptionalProps(props, propSite, { tone, showGrid: readBoolean, unit: readString });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const labels = readLabels(props.labels, atField(propSite, 'labels'));
      const values = readSeries(props.values, atField(propSite, 'values'), labels.length);
      const chart = { label, labels, values, ...style };
      if (type !== 'LineChart') return { id, type, props: chart };

      const compare = readOptionalProps(props, propSite, {
        seriesName: readNonEmptyString,
        compareName: readNonEmptyString,
        compareValues: (value, site) => readSeries(value, site, labels.length),
      });
      if ((compare.compareName === undefined) !== (compare.compareValues === undefined)) {
        const missing = compare.compareName === undefined ? 'compareName' : 'compareValues';
        fail(atField(propSite, missing), 'compareName 和 compareValues 必须同时提供');
      }
      return { id, type, props: { ...chart, ...compare } };
    }
    case 'ScatterChart': {
      const style = readOptionalProps(props, propSite, { tone, showGrid: readBoolean, xLabel: readNonEmptyString, yLabel: readNonEmptyString });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const labels = readLabels(props.labels, atField(propSite, 'labels'));
      const xValues = readSeries(props.xValues, atField(propSite, 'xValues'), labels.length, [-Infinity, Infinity]);
      const yValues = readSeries(props.yValues, atField(propSite, 'yValues'), labels.length, [-Infinity, Infinity]);
      return { id, type, props: { label, labels, xValues, yValues, ...style } };
    }
    case 'Diagram': {
      const style = readOptionalProps(props, propSite, { tone });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      return { id, type, props: { label, ...readDiagram(props, propSite), ...style } };
    }
    case 'GeoMap': {
      const style = readOptionalProps(props, propSite, { tone });
      const label = readNonEmptyString(props.label, atField(propSite, 'label'));
      const labels = readLabels(props.labels, atField(propSite, 'labels'));
      const latitudes = readSeries(props.latitudes, atField(propSite, 'latitudes'), labels.length, [-90, 90]);
      const longitudes = readSeries(props.longitudes, atField(propSite, 'longitudes'), labels.length, [-180, 180]);
      return { id, type, props: { label, labels, latitudes, longitudes, ...style } };
    }
    case 'Value': {
      const style = readOptionalProps(props, propSite, {
        size, weight, prefix: readString, unit: readString, tone: choice(valueTones), emphasis: readBoolean,
      });
      const scale = readNumber(props, 'scale', propSite);
      const offset = readNumber(props, 'offset', propSite);
      const result = { scale, offset, ...style };
      if (Object.hasOwn(props, 'precision')) {
        const precision = readNumber(props, 'precision', propSite);
        if (!Number.isInteger(precision) || precision < 0 || precision > 6) {
          fail(atField(propSite, 'precision'), '必须是 0 到 6 之间的整数');
        }
        Object.assign(result, { precision });
      }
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
