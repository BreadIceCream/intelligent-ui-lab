import {
  alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities,
  disclosureVariants, dividerVariants, dividerWeights, gridColumns, headingLevels, iconNames, imageAspectRatios,
  imageAssets, imageFits, imageWidths, justifications, listMarkers, orientations, radii, sizes, spacing, surfaces,
  textColors, tones, weights, type UINode, type Scalar,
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
  [T] extends [number[]] ? 'numbers' : never;
type Sample<T> = T extends (infer Value)[] ? readonly Sample<Value>[] : T;
type FieldSpec<T> = {
  domain: Domain<NonNullable<T>>;
  rule?: string;
  fixed?: boolean;
  defaultValue?: NonNullable<T>;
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

const label = fixed(required('nonEmpty', '示例'));
const content = required('text', '示例');
const boolean = optional('flag');
const size = optional(sizes);
const tone = optional(tones);
const align = optional(alignments);
const density = optional(densities);
const typography = { size, weight: optional(weights) };
const layout = { padding: optional(spacing), gap: optional(spacing) };
const panel = { ...layout, align, radius: optional(radii), surface: optional(surfaces), border: boolean };
const change = { label, onChange: required('event', 'event'), disabled: preset(boolean, false), size };
const numberControl = { ...change, value: required('numeric', 1), min: fixed(preset(optional('numeric'), 0)), max: fixed(preset(optional('numeric'), 100)) };
const textControl = { ...change, value: content, placeholder: fixed(optional('text')) };
const checkControl = { ...change, checked: required('flag', false) };
const choiceControl = { ...change, value: content, options: required('strings', ['示例'], '非空且各项非空、不重复，须包含 value') };
const chart = {
  label, labels: required('strings', ['示例'], '非空且每项非空'),
  values: required('numbers', [1], '与 labels 等长且均非负'), unit: optional('text'),
  tone, showGrid: boolean,
};

const contracts: Contracts = {
  Box: { container: true, fields: panel, use: '纵向布局，默认透明、无边框。' },
  Text: { fields: { content, ...typography, align, color: optional(textColors) }, use: '短正文，默认常规字重、主色。' },
  Markdown: { fields: { content, density }, use: '容器中的 Markdown 段落、列表或字面代码，换行写成 JSON 转义。' },
  Slider: {
    fields: { ...numberControl, tone, step: fixed(optional('numeric', '正数，max 和 value 均须从 min 按整步到达')) },
    use: '调节数值，min < max 且 value 在闭区间内。min、max、value 均为整数时缺省步长为 1，否则任意步长。默认中性色。',
  },
  Button: {
    fields: { label, onClick: required('event', 'event'), disabled: preset(boolean, false), size, variant: optional(buttonVariants), icon: fixed(optional(iconNames)), fullWidth: boolean },
    use: '点击时更新状态。默认主按钮、按内容定宽。',
  },
  Row: { container: true, fields: { ...layout, align, justify: optional(justifications), wrap: boolean }, use: '横向布局，默认基线对齐、两端分布、不换行。' },
  Grid: { container: true, fields: { ...layout, columns: optional(gridColumns) }, use: '响应式多列布局，默认最多两列，空间不足会换行。' },
  Heading: { fields: { content, level: optional(headingLevels), align }, use: '结构标题，默认二级。' },
  Divider: { fields: { variant: optional(dividerVariants), weight: optional(dividerWeights) }, use: '分隔线，默认细实线。' },
  Progress: { fields: { label, value: required('numeric', 1, '0–100'), size, tone }, use: '展示完成百分比，默认中性色。' },
  Input: { fields: textControl, use: '单行文本。' },
  Checkbox: { fields: checkControl, use: '复选框，状态为布尔。' },
  Select: { fields: choiceControl, use: '下拉单选。' },
  Value: {
    fields: {
      value: optional('numeric', '与 source 二选一'), source: fixed(optional('nonEmpty', '静态树数字控件引用')),
      scale: fixed(preset(optional('numeric'), 1)), offset: fixed(preset(optional('numeric'), 0)),
      precision: preset(optional('integer', '0–6，最大小数位'), 2), unit: optional('text'), ...typography,
    },
    use: '显示 value × scale + offset，要求有限结果。源文一律提供 value。',
  },
  Card: { container: true, fields: panel, use: '突出一组相关内容，默认有主题表面、边框和圆角。' },
  List: { container: true, fields: { ordered: preset(boolean, false), marker: optional(listMarkers), density }, use: '列表，默认项目符号，ordered 为 true 时编号。' },
  Disclosure: {
    container: true, fields: { label, defaultOpen: fixed(preset(boolean, false)), variant: optional(disclosureVariants), size },
    use: '展示可展开的补充说明，默认普通折叠样式。',
  },
  Image: {
    fields: { asset: fixed(required(imageAssets, imageAssets[0])), alt: fixed(content), aspectRatio: preset(optional(imageAspectRatios), '16:9'), fit: preset(optional(imageFits), 'cover'), width: optional(imageWidths), radius: optional(radii) },
    use: '显示本地配图，默认全宽，alt 描述图片。',
  },
  Icon: { fields: { name: fixed(required(iconNames, iconNames[0])), label, size, color: optional(textColors) }, use: '单色图标，label 提供可访问名称。' },
  Avatar: { fields: { name: label, size, shape: optional(avatarShapes) }, use: '姓名头像，默认圆形。' },
  Badge: { fields: { content, tone: preset(optional(badgeTones), 'neutral'), variant: optional(badgeVariants), size }, use: '状态徽标，默认浅底。' },
  CodeBlock: { fields: { code: fixed(content), language: fixed(optional('text')), wrap: boolean, size }, use: '字面代码，默认长行横向滚动。' },
  Table: {
    fields: {
      caption: label, columns: required('strings', ['示例'], '非空且每项非空'), rows: required('matrix', [['示例']], '每行与 columns 等长'),
      density, striped: boolean, align,
    },
    use: '精确数值或条目对照，默认无条纹、起始对齐。',
  },
  BarChart: { fields: chart, use: '比较单组分类数据，默认强调色、有网格。' },
  LineChart: { fields: chart, use: '展示单组数据趋势，默认强调色、有网格。' },
  Switch: { fields: checkControl, use: '开关，状态为布尔。' },
  Textarea: { fields: { ...textControl, rows: { ...optional('integer', '2–12'), sample: 3 } }, use: '多行文本，默认显示三行。' },
  RadioGroup: { fields: { ...choiceControl, orientation: optional(orientations) }, use: '平铺单选，默认纵排。' },
  SegmentedControl: { fields: { ...choiceControl, fullWidth: boolean }, use: '切换少量并列选项，默认按内容定宽。' },
  Stepper: {
    fields: { ...numberControl, value: required('safeInteger', 1), min: fixed(preset(optional('safeInteger'), 0)), max: fixed(preset(optional('safeInteger'), 100)) },
    use: '按 1 增减，min < max 且 value 在闭区间内。',
  },
};


type Kind = 'number' | 'string' | 'boolean';
export interface ComponentField {
  readonly kind: Kind | 'string[]' | 'string[][]' | 'number[]';
  readonly required: boolean;
  readonly values?: readonly (string | number)[];
  readonly description: string;
  readonly rule?: string;
  readonly target?: Kind;
  readonly defaultValue?: Scalar;
  readonly sample: Scalar | readonly unknown[];
}

export interface ComponentDefinition {
  readonly use: string;
  readonly container: boolean;
  readonly fields: Readonly<Record<string, ComponentField>>;
  readonly control?: { event: 'onClick' } | { event: 'onChange'; prop: 'value' | 'checked'; kind: Kind };
}

type Spec = { domain: keyof typeof domains | readonly (string | number)[]; sample?: Scalar | readonly unknown[];
  rule?: string; defaultValue?: Scalar; fixed?: boolean; optional?: true };

const domains = {
  text: ['string', '字符串'], nonEmpty: ['string', '非空字符串'], event: ['string', '状态引用'],
  numeric: ['number', '数值'], integer: ['number', '整数'], safeInteger: ['number', '安全整数'],
  flag: ['boolean', '布尔'], strings: ['string[]', '字符串[]'], matrix: ['string[][]', '字符串[][]'],
  numbers: ['number[]', '数值[]'],
} as const;

function describeField(spec: Spec): ComponentField {
  const values = typeof spec.domain === 'string' ? undefined : spec.domain;
  const [kind, description] = typeof spec.domain === 'string'
    ? domains[spec.domain]
    : [typeof spec.domain[0] === 'number' ? 'number' as const : 'string' as const, spec.domain.join('/')];
  const target = !spec.fixed && spec.domain !== 'event' &&
    (kind === 'boolean' || kind === 'number' || kind === 'string') ? kind : undefined;
  const sample = spec.sample ?? spec.defaultValue ?? values?.[0] ??
    (kind === 'number' ? 1 : kind === 'boolean' ? false : '示例');
  return Object.freeze({ kind, required: !spec.optional, values, description, rule: spec.rule,
    target, defaultValue: spec.defaultValue, sample });
}

function describeComponent(type: Component): ComponentDefinition {
  const { fields: specs, container, use } = contracts[type];
  const fields = Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, describeField(spec)]));
  const prop = fields.checked ? 'checked' : 'value';
  if (fields.onChange && !fields[prop]?.target) throw new Error(`${type} 缺少可写的 ${prop}`);
  const control: ComponentDefinition['control'] = fields.onClick ? { event: 'onClick' }
    : fields.onChange ? { event: 'onChange', prop, kind: fields[prop].target! } : undefined;
  return Object.freeze({ use, container: !!container, fields: Object.freeze(fields),
    control: control && Object.freeze(control) });
}

export const componentMetadata = Object.freeze(Object.fromEntries(
  componentTypes.map(type => [type, describeComponent(type)]),
) as Record<Component, ComponentDefinition>);
