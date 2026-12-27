import {
  alertTones, alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities,
  disclosureVariants, dividerVariants, dividerWeights, gridColumns, headingLevels, iconNames, imageAspectRatios,
  imageAssets, imageFits, imageLoadings, imageWidths, justifications, linkVariants, listMarkers, orientations, placements,
  progressTones, radii, sizes, skeletonLines, spacing, stackDirections, surfaces, tabVariants, textColors, tones, valueTones, weights,
  type ChoiceOptions, type CollectionKind, type UINode, type Scalar,
} from './types';

type Component = UINode['type'];
type NodeOf<C extends Component> = Extract<UINode, { type: C }>;
type Props<C extends Component> = NodeOf<C>['props'];
type Domain<T> =
  [T] extends [string] ? string extends T ? 'text' | 'nonEmpty' | 'event' : readonly T[] :
  [T] extends [number] ? number extends T ? 'numeric' | 'integer' | 'safeInteger' : readonly T[] :
  [T] extends [boolean] ? 'flag' :
  [T] extends [string[]] ? 'strings' :
  [T] extends [string[][]] ? 'matrix' :
  [T] extends [number[]] ? 'numbers' :
  [T] extends [ChoiceOptions] ? 'options' : never;
type Sample<T> = T extends (infer Value)[] ? readonly Sample<Value>[] : T;
export type ComponentFieldRecovery =
  | { readonly kind: 'choice'; readonly aliases?: Readonly<Record<string, string>> }
  | { readonly kind: 'iconName' }
  | { readonly kind: 'numberChoice' }
  | { readonly kind: 'boolean' };

type FieldSpec<T> = {
  domain: Domain<NonNullable<T>>;
  rule?: string;
  fixed?: boolean;
  defaultValue?: NonNullable<T>;
  recovery?: ComponentFieldRecovery;
} & ({ sample: Sample<NonNullable<T>> } | { optional: true });
type Contracts = {
  [C in Component]: {
    fields: { [P in keyof Props<C>]-?: FieldSpec<Props<C>[P]> };
    use: string;
  } & (NodeOf<C> extends { children: UINode[] } ? { container: true } : { container?: never });
};

function required<const Kind, const Value>(domain: Kind, sample: Value, rule?: string) {
  return { domain, sample, rule };
}

function optional<const Kind>(domain: Kind, rule?: string) {
  return { domain, optional: true, rule } as const;
}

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
const label = required('nonEmpty', '示例');
const content = required('text', '示例');
const boolean = optional('flag');
const visualBoolean = recoverable(boolean, booleanRecovery);
const size = recoverable(optional(sizes), sizeRecovery);
const radius = recoverable(optional(radii), sizeRecovery);
const gap = recoverable(optional(spacing), sizeRecovery);
const columns = recoverable(optional(gridColumns), numberChoiceRecovery);
const buttonAppearance = { size, variant: visualChoice(buttonVariants), icon: recoverable(optional(iconNames), iconNameRecovery) };
const tone = visualChoice(tones);
const align = visualChoice(alignments);
const density = visualChoice(densities);
const typography = { size, weight: visualChoice(weights) };
const layout = { padding: recoverable(optional(spacing), sizeRecovery), gap };
const panel = { ...layout, align, radius, surface: visualChoice(surfaces), border: visualBoolean };
const flex = { ...layout, align, justify: visualChoice(justifications), wrap: visualBoolean };
const change = { label, onChange: required('event', 'event'), disabled: preset(boolean, false), size };
const numberControl = { ...change, value: required('numeric', 1), min: fixed(preset(optional('numeric'), 0)), max: fixed(preset(optional('numeric'), 100)) };
const step = fixed(optional('numeric', '正数，max 和 value 均须从 min 按整步到达'));
const stepped = { step, prefix: optional('text'), unit: optional('text') };
const textControl = { ...change, value: content, placeholder: optional('text') };
const checkControl = { ...change, checked: required('flag', false) };
const optionRule = '非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一';
const options = required('options', ['示例'], `${optionRule}，须包含 value`);
const choiceControl = { ...change, value: content, options };
const title = optional('nonEmpty');
const sized = preset(size, 'md');
const chartData = {
  label, labels: required('strings', ['示例'], '非空且每项非空'),
  values: required('numbers', [1], '与 labels 等长且均非负'), unit: optional('text'),
};
const chart = { ...chartData, tone, showGrid: visualBoolean };
const dateRule = '0001–9999 年的有效公历日期，格式为 YYYY-MM-DD';

const contracts: Contracts = {
  Box: { container: true, fields: panel, use: '纵向布局，默认透明、无边框。' },
  Text: { fields: { content, ...typography, align, color: visualChoice(textColors) }, use: '短正文，默认常规字重、主色。' },
  Markdown: { fields: { content, density }, use: '容器中的 Markdown 段落、列表或字面代码，换行写成 JSON 转义。' },
  Slider: {
    fields: {
      ...numberControl, tone, ...stepped, showBounds: boolean,
    },
    use: '调节数值，min < max 且 value 在闭区间内。min、max、value 均为整数时缺省步长为 1，否则任意步长。默认中性色。',
  },
  Button: {
    fields: { label, onClick: required('event', 'event'), disabled: preset(boolean, false), ...buttonAppearance, fullWidth: visualBoolean },
    use: '点击时更新状态。默认主按钮、按内容定宽。',
  },
  Row: { container: true, fields: flex, use: '横向布局，默认基线对齐、两端分布、不换行。' },
  Grid: { container: true, fields: { ...layout, columns }, use: '响应式多列布局，默认最多两列，空间不足会换行。' },
  Heading: { fields: { content, level: optional(headingLevels), align }, use: '结构标题，默认二级。' },
  Divider: { fields: { variant: visualChoice(dividerVariants), weight: visualChoice(dividerWeights) }, use: '分隔线，默认细实线。' },
  Progress: {
    fields: { label, value: required('numeric', 1, '0–100'), size, tone: visualChoice(progressTones), showLabel: boolean },
    use: '展示完成百分比，默认中性色。showLabel 为 false 时隐藏可见标签和读数，保留可访问名称。',
  },
  Input: { fields: textControl, use: '单行文本。' },
  Checkbox: { fields: { ...checkControl, description: optional('text'), strikeThrough: boolean }, use: '复选框，状态为布尔。可在勾选后划去任务文字。' },
  Select: { fields: choiceControl, use: '下拉单选。' },
  Value: {
    fields: {
      value: optional('numeric', '与 source 二选一'), source: fixed(optional('nonEmpty', '静态树数字控件引用')),
      scale: fixed(preset(optional('numeric'), 1)), offset: fixed(preset(optional('numeric'), 0)),
      precision: optional('integer', '0–6，固定小数位数，整数也补零。省略时整数不补零，非整数默认 2 位'), unit: optional('text'),
      prefix: optional('text'), tone: visualChoice(valueTones), emphasis: visualBoolean, ...typography,
    },
    use: '显示 value × scale + offset，要求有限结果。源文一律提供 value。',
  },
  Card: { container: true, fields: panel, use: '突出一组相关内容，默认有主题表面、边框和圆角。' },
  List: { container: true, fields: { ordered: preset(boolean, false), marker: visualChoice(listMarkers), density }, use: '列表，默认项目符号，ordered 为 true 时编号。' },
  Disclosure: {
    container: true, fields: { label, defaultOpen: fixed(preset(boolean, false)), variant: visualChoice(disclosureVariants), size },
    use: '展示可展开的补充说明，默认普通折叠样式。',
  },
  Image: {
    fields: { asset: fixed(required(imageAssets, imageAssets[0])), alt: content, aspectRatio: preset(visualChoice(imageAspectRatios), '16:9'), fit: preset(visualChoice(imageFits), 'cover'), width: visualChoice(imageWidths), radius, loading: optional(imageLoadings) },
    use: '显示本地配图，默认全宽，alt 描述图片。',
  },
  Icon: { fields: { name: required(iconNames, iconNames[0]), label, size, color: visualChoice(textColors), tile: visualBoolean }, use: '单色图标，label 提供可访问名称。' },
  Avatar: { fields: { name: label, size, shape: visualChoice(avatarShapes) }, use: '姓名头像，默认圆形。' },
  Badge: { fields: { content, tone: preset(visualChoice(badgeTones), 'neutral'), variant: visualChoice(badgeVariants), size, dot: visualBoolean }, use: '状态徽标，默认浅底。可加状态点。' },
  CodeBlock: { fields: { code: fixed(content), language: fixed(optional('text')), wrap: visualBoolean, size }, use: '字面代码，默认长行横向滚动。' },
  Table: {
    fields: {
      caption: label, columns: required('strings', ['示例'], '非空且每项非空'), rows: required('matrix', [['示例']], '每行与 columns 等长'),
      density, striped: visualBoolean, align, sortable: boolean,
      columnAligns: { ...optional('strings', '与 columns 等长，每项为 start、center 或 end'), sample: ['start'] },
      emphasisColumn: { ...optional('integer', '从 0 起算，须为现有列索引'), sample: 0 },
    },
    use: '精确数值或条目对照，默认无条纹、起始对齐。sortable 开启时可按列排序。',
  },
  BarChart: { fields: chart, use: '比较单组分类数据，默认强调色、有网格。' },
  LineChart: {
    fields: {
      ...chart, seriesName: optional('nonEmpty'),
      compareName: optional('nonEmpty', '与 compareValues 同时提供'),
      compareValues: { ...optional('numbers', '与 compareName 同时提供，与 labels 等长且均非负'), sample: [1] },
    },
    use: '展示一组或两组数据趋势，默认强调色、有网格。',
  },
  Switch: { fields: checkControl, use: '开关，状态为布尔。' },
  Textarea: { fields: { ...textControl, rows: { ...optional('integer', '2–12'), sample: 3 }, monospace: visualBoolean }, use: '多行文本，默认显示三行。可用等宽字体编辑代码。' },
  RadioGroup: { fields: { ...choiceControl, orientation: optional(orientations) }, use: '平铺单选，默认纵排。' },
  SegmentedControl: { fields: { ...choiceControl, fullWidth: visualBoolean }, use: '切换少量并列选项，默认按内容定宽。' },
  Stepper: {
    fields: { ...numberControl, value: required('safeInteger', 1), min: fixed(preset(optional('safeInteger'), 0)), max: fixed(preset(optional('safeInteger'), 100)) },
    use: '按 1 增减，min < max 且 value 在闭区间内。',
  },
  DatePicker: {
    fields: {
      ...change, value: required('text', '2025-01-01', dateRule),
      min: fixed({ ...optional('text', dateRule), sample: '0001-01-01' }),
      max: fixed({ ...optional('text', dateRule), sample: '9999-12-31' }),
    },
    use: '选择单个日历日并发出字符串 input 事件。value 必须在提供的 min 和 max 范围内，包含端点。',
  },
  CopyButton: {
    fields: { text: required('text', '待复制的内容'), label: optional('nonEmpty'), ...buttonAppearance, disabled: boolean },
    use: '用户主动点击时复制 text，默认标签为“复制”，默认图标为 copy。',
  },
  Link: {
    fields: {
      label, href: fixed(required('text', 'https://example.com/', '显式 HTTPS、有主机名且无凭据、空白或反斜杠')),
      size, variant: visualChoice(linkVariants),
    },
    use: '显示目标主机名，用户主动点击时在隔离窗口打开。默认普通链接。',
  },
  Show: { container: true, fields: { when: required('flag', true) }, use: '当 when 为 true 时显示子节点。' },
  Carousel: {
    container: true, fields: { label, columns: preset(columns, 3), gap },
    use: '横向浏览子节点，默认显示最多三列。',
  },
  Formula: {
    fields: { expression: required('text', '\\frac{a}{b}'), inline: visualBoolean, size },
    use: '排版数学表达式，默认独立显示。无效表达式回退为字面文本。',
  },
  DonutChart: { fields: { ...chartData, size }, use: '显示分类占比和合计，允许所有值为零。' },
  Diagram: {
    fields: {
      label, levels: required('matrix', [['来源'], ['目标']], '非空且各层非空，节点名均非空且全局唯一'),
      edges: required('matrix', [['来源', '目标']], '每项为 [来源名, 目标名]，只可连向更靠下的层'), tone,
    },
    use: '显示分层节点和向下的连线。',
  },
  GeoMap: {
    fields: {
      label, labels: required('strings', ['北京'], '非空且每项非空'),
      latitudes: required('numbers', [39.9], '与 labels 等长，纬度范围为 −90 到 90'),
      longitudes: required('numbers', [116.4], '与 labels 等长，经度范围为 −180 到 180'), tone,
    },
    use: '在离线示意地图上标注地点。',
  },
  Stack: {
    container: true, fields: { direction: preset(visualChoice(stackDirections), 'column'), ...flex, wrap: preset(visualBoolean, false) },
    use: '沿行或列排列子节点，默认纵向且不换行。',
  },
  Spacer: {
    fields: { size: sized, orientation: preset(visualChoice(orientations), 'vertical'), grow: preset(visualBoolean, false) },
    use: '保留固定间距，grow 启用时占据剩余空间。',
  },
  ScrollArea: { container: true, fields: { label, height: preset(size, 'md') }, use: '固定令牌高度的滚动容器。' },
  AspectRatio: { container: true, fields: { ratio: preset(visualChoice(imageAspectRatios), '16:9') }, use: '以固定比例展示子节点。' },
  NumberInput: {
    fields: { ...numberControl, ...stepped },
    use: '输入有限数并支持微调。min < max，value 在闭区间内。显式指定 step 时，max 和 value 须从 min 按整步到达。',
  },
  RangeSlider: {
    fields: {
      ...numberControl, ...stepped,
      value: required('numbers', [20, 80], '两个有序有限数，均在 min 到 max 的闭区间内'),
      step: fixed(optional('numeric', '正数，max 和两个端点均须从 min 按整步到达')),
      tone, showBounds: boolean,
    },
    use: '调节区间的两个端点。min < max。min、max、两个端点均为整数时缺省步长为 1，否则任意步长。',
  },
  Combobox: { fields: { ...choiceControl, placeholder: textControl.placeholder }, use: '筛选并选择一个选项，提交字符串值。' },
  MultiSelect: {
    fields: { ...change, value: required('strings', [], '可以为空，不重复且每项都是当前选项的值'),
      options: required('options', ['示例'], optionRule), placeholder: textControl.placeholder },
    use: '选择零个或多个选项，提交字符串数组。',
  },
  Tabs: {
    container: true, fields: { ...choiceControl, variant: preset(visualChoice(tabVariants), 'line') },
    use: '由 value 和 onChange 控制选中的标签页。options 与直接子节点按顺序一一对应，动态列表放在面板内。',
  },
  Tooltip: { fields: { label, content, placement: preset(visualChoice(placements), 'top') }, use: '悬停或聚焦时展示简短说明。' },
  Popover: { container: true, fields: { label, title, placement: preset(visualChoice(placements), 'bottom') }, use: '点击后在触发点旁展开子节点。' },
  Dialog: { container: true, fields: { label, title: label, description: textControl.placeholder, size: sized }, use: '点击后打开模态对话框。' },
  Spinner: { fields: { label, size: sized, tone: preset(tone, 'neutral') }, use: '以可访问标签说明等待状态。' },
  Skeleton: {
    fields: { label, lines: preset(recoverable(optional(skeletonLines), numberChoiceRecovery), 3), size: sized, animate: preset(visualBoolean, true) },
    use: '显示加载占位，默认三行并启用动画。',
  },
  Alert: { fields: { content, title, tone: preset(visualChoice(alertTones), 'neutral') }, use: '展示状态、提醒或错误反馈。' },
  AreaChart: { fields: chart, use: '用面积展示一组数值趋势，默认强调色、有网格。' },
  ScatterChart: {
    fields: {
      label, labels: chartData.labels, xValues: required('numbers', [0], '与 labels 等长，允许负数'),
      yValues: required('numbers', [0], '与 labels 等长，允许负数'), xLabel: title, yLabel: title, tone, showGrid: visualBoolean,
    },
    use: '展示成对的数值点位，默认强调色、有网格。',
  },
};


type Kind = 'number' | 'string' | 'boolean';
type ControlKind = Kind | 'number[]' | 'string[]';
export interface ComponentField {
  readonly kind: Kind | CollectionKind;
  readonly required: boolean;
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
  readonly fields: Readonly<Record<string, ComponentField>>;
  readonly control?: { event: 'onClick' } | { event: 'onChange'; prop: 'value' | 'checked'; kind: ControlKind };
}

type Spec = { domain: keyof typeof domains | readonly (string | number)[]; sample?: Scalar | readonly unknown[];
  rule?: string; defaultValue?: Scalar; fixed?: boolean; optional?: true; recovery?: ComponentFieldRecovery };

const domains = {
  text: ['string', '字符串'], nonEmpty: ['string', '非空字符串'], event: ['string', '状态引用'],
  numeric: ['number', '数值'], integer: ['number', '整数'], safeInteger: ['number', '安全整数'],
  flag: ['boolean', '布尔'], strings: ['string[]', '字符串[]'], matrix: ['string[][]', '字符串[][]'],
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
  return Object.freeze({ kind, required: !spec.optional, values, description, rule: spec.rule,
    target, defaultValue: spec.defaultValue, sample, ...(spec.recovery && { recovery: spec.recovery }) });
}

function describeComponent(type: Component): ComponentDefinition {
  const { fields: specs, container, use } = contracts[type];
  const fields = Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, describeField(spec)]));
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
  return Object.freeze({ use, container: !!container, fields: Object.freeze(fields),
    control: control && Object.freeze(control) });
}

export const componentMetadata = Object.freeze(Object.fromEntries(
  componentTypes.map(type => [type, describeComponent(type)]),
) as Record<Component, ComponentDefinition>);
