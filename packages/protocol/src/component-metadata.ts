import {
  alertTones, alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities,
  decorations, disclosureVariants, dividerVariants, dividerWeights, flexAlignments, gridColumns, headingLevels, iconFills, iconNames, imageAspectRatios,
  imageAssets, imageFits, imageLoadings, imageWidths, inputModes, justifications, linkVariants, listMarkers, orientations, placements, pointSizes,
  progressTones, radii, sizes, skeletonLines, spacing, stackDirections, strokeWidths, surfaces, tabVariants, textColors, tones, valueTones, verticalAlignments, weights,
  type ChoiceOptions, type CollectionKind, type UINode, type Scalar,
} from './types';

type Component = UINode['type'];
type NodeOf<C extends Component> = Extract<UINode, { type: C }>;
type Props<C extends Component> = NodeOf<C>['props'];
type Domain<T> =
  [T] extends [string] ? string extends T ? 'text' | 'nonEmpty' | 'event' : readonly T[] :
  [T] extends [number] ? number extends T ? 'numeric' | 'integer' | 'safeInteger' : readonly T[] :
  [T] extends [boolean] ? 'flag' :
  [T] extends [string[]] ? 'strings' | 'nonEmptyStrings' :
  [T] extends [string[][]] ? 'matrix' :
  [T] extends [number[]] ? 'numbers' :
  [T] extends [ChoiceOptions] ? 'options' : never;
type Sample<T> = T extends (infer Value)[] ? readonly Sample<Value>[] : T;
export type ComponentFieldRecovery =
  | { readonly kind: 'choice'; readonly aliases?: Readonly<Record<string, string>> }
  | { readonly kind: 'iconName' }
  | { readonly kind: 'numberChoice' }
  | { readonly kind: 'boolean' };

type FieldOptions = {
  rule?: string;
  fixed?: boolean;
  recovery?: ComponentFieldRecovery;
  /** 未声明时，JSX 沿用静态树的字段定义。 */
  jsx?: false | { required: true; rule?: string };
  /** 修复时不得丢失这项文字。可编辑的状态值另由绑定契约保护。 */
  preserveText?: true;
};

type FieldSpec<T> = FieldOptions & {
  domain: Domain<NonNullable<T>>;
  defaultValue?: NonNullable<T>;
} & ({ sample: Sample<NonNullable<T>> } | { optional: true });
type Contracts = {
  [C in Component]: {
    fields: { [P in keyof Props<C>]-?: FieldSpec<Props<C>[P]> };
    sources?: readonly [keyof Props<C> & string, keyof Props<C> & string];
    use: string;
  } & (NodeOf<C> extends { children: UINode[] }
    ? { container: true; requiresCompleteChildren?: true; allowDecorative?: never }
    : { container?: never; requiresCompleteChildren?: never; allowDecorative?: true });
};

function required<const Kind, const Value>(domain: Kind, sample: Value, rule?: string) {
  return { domain, sample, rule };
}

function optional<const Kind>(domain: Kind, rule?: string) {
  return { domain, optional: true, rule } as const;
}

function displayText<T>(spec: T) { return { ...spec, preserveText: true as const }; }
function fixed<T>(spec: T) { return { ...spec, fixed: true }; }
function preset<T, const D extends Scalar>(spec: T, defaultValue: D) { return { ...spec, defaultValue }; }

const choiceRecovery = Object.freeze({ kind: 'choice' } as const);
const iconNameRecovery = Object.freeze({ kind: 'iconName' } as const);
const sizeRecovery = Object.freeze({ kind: 'choice', aliases: Object.freeze({ medium: 'md', large: 'lg' }) } as const);
const numberChoiceRecovery = Object.freeze({ kind: 'numberChoice' } as const);
const booleanRecovery = Object.freeze({ kind: 'boolean' } as const);

function recoverable<T extends { optional: true }>(spec: T, recovery: ComponentFieldRecovery) {
  return { ...spec, recovery };
}

function visualChoice<const Values extends readonly string[]>(values: Values) {
  return recoverable(optional(values), choiceRecovery);
}

// 只允许忽略已登记的展示属性。值仍须由编译器检查为无害的静态字面量。
export const ignoredRecoveryAttributes = Object.freeze({ className: 'classList' } as const);

// 展示文案可由状态或计算结果提供。资源选择、事件身份与结构约束单独固定。
const label = displayText(required('nonEmpty', '示例'));
const stringValue = required('text', '示例');
const content = displayText(stringValue);
const boolean = optional('flag');
const visualBoolean = recoverable(boolean, booleanRecovery);
const size = recoverable(optional(sizes), sizeRecovery);
const radius = recoverable(optional(radii), sizeRecovery);
const gap = recoverable(optional(spacing), sizeRecovery);
const columns = recoverable(optional(gridColumns), numberChoiceRecovery);
const tone = visualChoice(tones);
const buttonAppearance = {
  size, variant: visualChoice(buttonVariants), icon: recoverable(optional(iconNames), iconNameRecovery),
  fullWidth: visualBoolean, tone, radius,
};
const align = visualChoice(alignments);
const density = visualChoice(densities);
const weight = visualChoice(weights);
const color = visualChoice(textColors);
const typography = { size, weight };
const layout = { padding: gap, paddingX: gap, paddingY: gap, gap, grow: visualBoolean };
const axisGaps = { rowGap: gap, columnGap: gap };
const panel = { ...layout, align, radius, surface: visualChoice(surfaces), border: visualBoolean };
const flex = { ...layout, ...axisGaps, align: visualChoice(flexAlignments), justify: visualChoice(justifications), wrap: visualBoolean };
const description = displayText(optional('text'));
const change = { label, onChange: required('event', 'event'), disabled: preset(boolean, false), size, description };
const numberControl = { ...change, value: required('numeric', 1), min: fixed(preset(optional('numeric'), 0)), max: fixed(preset(optional('numeric'), 100)) };
const step = fixed(optional('numeric', '正数，max 和 value 均须从 min 按整步到达'));
const stepped = { step, prefix: optional('text'), unit: optional('text') };
const textControl = { ...change, value: stringValue, placeholder: optional('text'), inputMode: optional(inputModes), radius };
const checkControl = { ...change, checked: required('flag', false) };
const optionRule = '非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一';
const options = required('options', ['示例'], `${optionRule}，须包含 value`);
const choiceControl = { ...change, value: stringValue, options };
const title = displayText(optional('nonEmpty'));
const sized = preset(size, 'md');
const chartData = {
  label, labels: required('nonEmptyStrings', ['示例'], '非空且每项非空'),
  values: required('numbers', [1], '与 labels 等长且均非负'), unit: optional('text'),
};
const defaultOpen = fixed(boolean);
const chart = { ...chartData, tone, showGrid: visualBoolean, defaultOpen };
const strokeWidth = recoverable(optional(strokeWidths), numberChoiceRecovery);
const trend = { ...chart, showDots: visualBoolean, strokeWidth };
const dateRule = '0001–9999 年的有效公历日期，格式为 YYYY-MM-DD';

const contracts: Contracts = {
  Box: { container: true, fields: panel, use: '纵向，默认透明无边框。' },
  Text: { fields: { content, ...typography, align, color, italic: visualBoolean, decoration: visualChoice(decorations) }, use: '短正文，默认常规字重、主色。' },
  Markdown: { fields: { content, density }, use: 'Markdown 段落、列表、代码示例，换行用 JSON 转义。' },
  Slider: {
    fields: {
      ...numberControl, tone, ...stepped, showBounds: boolean,
    },
    use: '滑块。min < max，value 在闭区间内。三者全为整数时默认步长 1，否则不限。默认中性色。',
  },
  Button: {
    fields: { label, onClick: required('event', 'event'), disabled: preset(boolean, false), ...buttonAppearance },
    use: '点击更新状态，默认主按钮、按内容定宽。',
  },
  Row: { container: true, fields: flex, use: '横向，默认基线对齐、两端分布、不换行。' },
  Grid: { container: true, fields: { ...layout, ...axisGaps, columns }, use: '网格，默认最多两列，窄处换行。' },
  Heading: { fields: { content, level: optional(headingLevels), align, color, weight }, use: '标题，默认二级。' },
  Divider: { allowDecorative: true, fields: { variant: visualChoice(dividerVariants), weight: visualChoice(dividerWeights), orientation: optional(orientations) }, use: '分隔线，默认细实线。' },
  Progress: {
    fields: { label, value: required('numeric', 1, '0–100'), size, tone: visualChoice(progressTones), showLabel: boolean },
    use: '百分比，默认中性色。showLabel={false} 隐藏标签与读数，保留可访问名称。',
  },
  Input: { fields: textControl, use: '单行文本。' },
  Checkbox: { fields: { ...checkControl, strikeThrough: boolean }, use: '布尔勾选，可划去已完成项。' },
  Select: { fields: { ...choiceControl, radius }, use: '下拉单选。' },
  Value: {
    sources: ['value', 'source'],
    fields: {
      value: { ...optional('numeric', '与 source 二选一'), jsx: { required: true } },
      source: { ...fixed(optional('nonEmpty', '静态树数字控件引用')), jsx: false },
      scale: fixed(preset(optional('numeric'), 1)), offset: fixed(preset(optional('numeric'), 0)),
      precision: optional('integer', '0–6，固定小数位数，整数也补零。省略时整数不补零，非整数默认 2 位'), unit: optional('text'),
      prefix: optional('text'), tone: visualChoice(valueTones), emphasis: visualBoolean, ...typography, align,
    },
    use: '必须传 value。显示 value × scale + offset，结果须有限。',
  },
  Card: { container: true, fields: { ...panel, title }, use: '分组卡片，默认主题底色、边框、圆角。title 显示在内容前。' },
  List: { container: true, fields: { ordered: preset(boolean, false), marker: visualChoice(listMarkers), density, gap }, use: '默认项目符号，ordered={true} 编号。' },
  Disclosure: {
    container: true, fields: { label, defaultOpen: fixed(preset(boolean, false)), variant: visualChoice(disclosureVariants), size, radius },
    use: '可展开的补充内容，默认普通折叠。',
  },
  Image: {
    fields: { asset: fixed(required(imageAssets, imageAssets[0])), alt: content, aspectRatio: preset(visualChoice(imageAspectRatios), '16:9'), fit: preset(visualChoice(imageFits), 'cover'), width: visualChoice(imageWidths), radius, border: visualBoolean, loading: optional(imageLoadings) },
    use: '本地图片，默认全宽，alt 写图片说明。',
  },
  Icon: {
    allowDecorative: true,
    sources: ['name', 'd'],
    fields: {
      name: optional(iconNames), label, size, color, tile: visualBoolean,
      d: fixed({ ...optional('nonEmpty', '标准 SVG 路径，最多 4096 字符、256 条命令，坐标绝对值不超过 8192'), sample: 'M4 12l5 5L20 6' }),
      viewBox: fixed({ ...optional('nonEmpty', '仅 d，默认 0 0 24 24，宽高 1–8192'), sample: '0 0 24 24' }),
      fill: { ...visualChoice(iconFills), rule: '仅 d，默认 none' }, strokeWidth,
    },
    use: '单色图标，label 为可访问名称。name 与 d 二选一。自绘只写路径，不写 SVG 标签。tile 省略 color 时随主题，浅色下蓝底白图。指定 color 则前景着色、底色变淡，primary 为正文色。',
  },
  Avatar: { fields: { name: label, size, tone, shape: visualChoice(avatarShapes) }, use: '姓名头像，默认圆形。' },
  Badge: { fields: { content, tone: preset(visualChoice(badgeTones), 'neutral'), variant: visualChoice(badgeVariants), size, dot: visualBoolean, radius }, use: '浅底状态徽标，可加圆点。' },
  CodeBlock: { fields: { code: fixed(content), language: fixed(optional('text')), wrap: visualBoolean, size, radius }, use: '字面代码，长行默认横滚。' },
  Table: {
    fields: {
      caption: label, columns: required('nonEmptyStrings', ['示例'], '非空且每项非空'), rows: required('matrix', [['示例']], '每行与 columns 等长'),
      density, striped: visualBoolean, align, sortable: boolean, border: visualBoolean, radius, verticalAlign: visualChoice(verticalAlignments),
      columnAligns: { ...optional('strings', '与 columns 等长，每项为 start、center 或 end'), sample: ['start'] },
      emphasisColumn: { ...optional('integer', '从 0 起算，须为现有列索引'), sample: 0 },
    },
    use: '表格，默认无条纹、起始对齐。sortable 启用列排序。',
  },
  BarChart: { fields: { ...chart, orientation: optional(orientations) }, use: '分类比较，默认强调色、有网格。' },
  LineChart: {
    fields: {
      ...trend, seriesName: title,
      compareName: displayText(optional('nonEmpty', '与 compareValues 同时提供')),
      compareValues: { ...optional('numbers', '与 compareName 同时提供，与 labels 等长且均非负'), sample: [1] },
    },
    use: '一或两组趋势，默认强调色、有网格。',
  },
  Switch: { fields: checkControl, use: '布尔开关。' },
  Textarea: { fields: { ...textControl, rows: { ...optional('integer', '2–12'), sample: 3 }, monospace: visualBoolean }, use: '多行文本，默认三行，支持等宽字体。' },
  RadioGroup: { fields: { ...choiceControl, orientation: optional(orientations) }, use: '平铺单选，默认纵排。' },
  SegmentedControl: { fields: { ...choiceControl, fullWidth: visualBoolean }, use: '分段单选，默认按内容定宽。' },
  Stepper: {
    fields: { ...numberControl, radius, value: required('safeInteger', 1), min: fixed(preset(optional('safeInteger'), 0)), max: fixed(preset(optional('safeInteger'), 100)) },
    use: '按 1 增减，min < max，value 在闭区间内。',
  },
  DatePicker: {
    fields: {
      ...change, radius, value: required('text', '2025-01-01', dateRule),
      min: fixed({ ...optional('text', dateRule), sample: '0001-01-01' }),
      max: fixed({ ...optional('text', dateRule), sample: '9999-12-31' }),
    },
    use: '选择日期，input 返回字符串。value 须在所给上下界内，含端点。',
  },
  CopyButton: {
    fields: { text: required('text', '待复制的内容'), label: title, ...buttonAppearance, disabled: boolean },
    use: '点击复制 text，默认标签“复制”、图标 copy。',
  },
  Link: {
    fields: {
      label, href: fixed(required('text', 'https://example.com/', '显式 HTTPS、有主机名且无凭据、空白或反斜杠')),
      size, variant: visualChoice(linkVariants),
    },
    use: '显示主机名，点击在隔离窗口打开。默认普通链接。',
  },
  Show: { container: true, fields: { when: required('flag', true) }, use: 'when={true} 时显示子节点。' },
  Carousel: {
    container: true, fields: { label, columns: preset(columns, 3), gap },
    use: '横向浏览，默认最多三列。',
  },
  Formula: {
    fields: { expression: displayText(required('text', '\\frac{a}{b}')), inline: visualBoolean, size, color },
    use: '数学排版，默认独立显示。无效时显示原文。',
  },
  DonutChart: { fields: { ...chartData, size, showTotal: visualBoolean, showPercentage: visualBoolean }, use: '占比与合计，允许全零。' },
  Diagram: {
    fields: {
      label, levels: required('matrix', [['来源'], ['目标']], '非空且各层非空，节点名均非空且全局唯一'),
      edges: required('matrix', [['来源', '目标']], '每项为 [来源名, 目标名]，只可连向更靠下的层'), tone, gap, radius, defaultOpen,
    },
    use: '分层节点和向下的连线。',
  },
  GeoMap: {
    fields: {
      label, labels: required('nonEmptyStrings', ['北京'], '非空且每项非空'),
      latitudes: required('numbers', [39.9], '与 labels 等长，纬度范围为 −90 到 90'),
      longitudes: required('numbers', [116.4], '与 labels 等长，经度范围为 −180 到 180'), tone, showCoordinates: visualBoolean,
    },
    use: '离线地图标记。',
  },
  Stack: {
    container: true, fields: { direction: preset(visualChoice(stackDirections), 'column'), ...flex, wrap: preset(visualBoolean, false) },
    use: '按行或列排列，默认纵向不换行。',
  },
  Spacer: {
    allowDecorative: true,
    fields: { size: sized, orientation: preset(visualChoice(orientations), 'vertical'), grow: preset(visualBoolean, false) },
    use: '留空，grow 填满剩余空间。',
  },
  ScrollArea: { container: true, fields: { label, height: preset(size, 'md'), radius }, use: '固定高度的滚动区域。' },
  AspectRatio: { container: true, fields: { ratio: preset(visualChoice(imageAspectRatios), '16:9'), radius }, use: '固定宽高比。' },
  NumberInput: {
    fields: { ...numberControl, ...stepped, radius },
    use: '输入和微调数值。min < max，value 在闭区间内。',
  },
  RangeSlider: {
    fields: {
      ...numberControl, ...stepped,
      value: required('numbers', [20, 80], '两个有序有限数，均在 min 到 max 的闭区间内'),
      step: fixed(optional('numeric', '正数，max 和两个端点均须从 min 按整步到达')),
      tone, showBounds: boolean,
    },
    use: '双滑块。min < max，边界与端点全为整数时默认步长 1，否则不限。',
  },
  Combobox: { fields: { ...choiceControl, radius, placeholder: textControl.placeholder }, use: '可搜索单选，返回字符串。' },
  MultiSelect: {
    fields: { ...change, radius, value: required('strings', [], '可以为空，不重复且每项都是当前选项的值'),
      options: required('options', ['示例'], optionRule), placeholder: textControl.placeholder },
    use: '多选或清空，返回字符串数组。',
  },
  Tabs: {
    container: true, requiresCompleteChildren: true, fields: { ...choiceControl, fullWidth: visualBoolean, variant: preset(visualChoice(tabVariants), 'line') },
    use: '受控页签。每个选项按序对应一个直接子节点。动态列表放在面板内。',
  },
  Tooltip: { fields: { label, content, radius, placement: preset(visualChoice(placements), 'top') }, use: '悬停或聚焦时显示提示。' },
  Popover: { container: true, fields: { label, title, radius, placement: preset(visualChoice(placements), 'bottom') }, use: '点击在触发点旁展开。' },
  Dialog: { container: true, fields: { label, title: label, description, size: sized, radius }, use: '点击打开模态对话框。' },
  Spinner: { fields: { label, size: sized, tone: preset(tone, 'neutral') }, use: '带可访问名称的等待提示。' },
  Skeleton: {
    fields: { label, radius, lines: preset(recoverable(optional(skeletonLines), numberChoiceRecovery), 3), size: sized, animate: preset(visualBoolean, true) },
    use: '加载占位，默认三行动画。',
  },
  Alert: { fields: { content, title, radius, tone: preset(visualChoice(alertTones), 'neutral') }, use: '状态、提醒或错误信息。' },
  AreaChart: { fields: trend, use: '面积趋势，默认强调色、有网格。' },
  ScatterChart: {
    fields: {
      label, labels: chartData.labels, xValues: required('numbers', [0], '与 labels 等长，允许负数'),
      yValues: required('numbers', [0], '与 labels 等长，允许负数'), xLabel: title, yLabel: title, tone, showGrid: visualBoolean,
      pointSize: recoverable(optional(pointSizes), numberChoiceRecovery), defaultOpen,
    },
    use: '散点，默认强调色、有网格。',
  },
};


type Kind = 'number' | 'string' | 'boolean';
type ControlKind = Kind | 'number[]' | 'string[]';
export interface ComponentField {
  readonly domain: keyof typeof domains | 'enum';
  readonly kind: Kind | CollectionKind;
  readonly required: boolean;
  readonly preserveText?: true;
  readonly values?: readonly (string | number)[];
  readonly description: string;
  readonly rule?: string;
  readonly target?: Kind | CollectionKind;
  readonly defaultValue?: Scalar;
  readonly recovery?: ComponentFieldRecovery;
  readonly sample: Scalar | readonly unknown[];
}

export interface ComponentDefinition {
  readonly use: string;
  readonly container: boolean;
  readonly requiresCompleteChildren?: true;
  /** 静态树必须提供其中一个来源。JSX 仍需遵守 jsxFields 的可用范围。 */
  readonly sources?: readonly [string, string];
  readonly fields: Readonly<Record<string, ComponentField>>;
  readonly jsxFields: Readonly<Record<string, ComponentField>>;
  /** 仅无语义文案、无事件和无依赖的静态子节点可作装饰。 */
  readonly allowDecorative?: true;
  readonly control?: { event: 'onClick' } | { event: 'onChange'; prop: 'value' | 'checked'; kind: ControlKind };
}

type Spec = FieldOptions & { domain: keyof typeof domains | readonly (string | number)[]; sample?: Scalar | readonly unknown[];
  defaultValue?: Scalar; optional?: true };

const domains = {
  text: ['string', '字符串'], nonEmpty: ['string', '非空字符串'], event: ['string', '状态引用'],
  numeric: ['number', '数值'], integer: ['number', '整数'], safeInteger: ['number', '安全整数'],
  flag: ['boolean', '布尔'], strings: ['string[]', '字符串[]'], nonEmptyStrings: ['string[]', '字符串[]'],
  matrix: ['string[][]', '字符串[][]'],
  numbers: ['number[]', '数值[]'], options: ['option[]', '选项[]'],
} as const;

function describeField(spec: Spec): ComponentField {
  const values = typeof spec.domain === 'string' ? undefined : spec.domain;
  const [kind, description] = typeof spec.domain === 'string'
    ? domains[spec.domain]
    : [typeof spec.domain[0] === 'number' ? 'number' as const : 'string' as const, spec.domain.join('/')];
  const target = !spec.fixed && spec.domain !== 'event' ? kind : undefined;
  const sample = spec.sample ?? spec.defaultValue ?? values?.[0] ??
    (kind === 'number' ? 1 : kind === 'boolean' ? false : '示例');
  return Object.freeze({ domain: typeof spec.domain === 'string' ? spec.domain : 'enum',
    kind, required: !spec.optional, values, description, rule: spec.rule,
    target, defaultValue: spec.defaultValue, sample, ...(spec.recovery && { recovery: spec.recovery }),
    ...(spec.preserveText && { preserveText: spec.preserveText }) });
}

// 在目录创建时派生一次。没有声明差异的组件和字段共用冻结的定义。
function projectJsxFields(fields: ComponentDefinition['fields'], specs: Readonly<Record<string, FieldOptions>>) {
  let projected: Record<string, ComponentField> | undefined;
  for (const [key, { jsx }] of Object.entries(specs)) {
    if (jsx === undefined) continue;
    projected ??= { ...fields };
    if (jsx === false) delete projected[key];
    else projected[key] = Object.freeze({ ...fields[key], required: jsx.required, rule: jsx.rule });
  }
  return projected ? Object.freeze(projected) : fields;
}

function describeComponent(type: Component): ComponentDefinition {
  const { fields: specs, container, requiresCompleteChildren, use, allowDecorative, sources } = contracts[type];
  const fields = Object.freeze(Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, describeField(spec)])));
  const prop = fields.checked ? 'checked' : 'value';
  let control: ComponentDefinition['control'];
  if (fields.onClick) control = { event: 'onClick' };
  else if (fields.onChange) {
    const kind = fields[prop]?.target;
    if (kind !== 'boolean' && kind !== 'number' && kind !== 'string' && kind !== 'number[]' && kind !== 'string[]') {
      throw new Error(`${type} 缺少可写的 ${prop}`);
    }
    control = { event: 'onChange', prop, kind };
  }
  return Object.freeze({ use, container: !!container, fields, jsxFields: projectJsxFields(fields, specs),
    ...(sources && { sources: Object.freeze(sources) }),
    ...(allowDecorative && { allowDecorative }),
    ...(requiresCompleteChildren && { requiresCompleteChildren }),
    control: control && Object.freeze(control) });
}

export const componentMetadata = Object.freeze(Object.fromEntries(
  componentTypes.map(type => [type, describeComponent(type)]),
) as Record<Component, ComponentDefinition>);
