import {
  alignments, avatarShapes, badgeTones, badgeVariants, buttonVariants, componentTypes, densities,
  disclosureVariants, dividerVariants, dividerWeights, gridColumns, headingLevels, iconNames, imageAspectRatios,
  imageAssets, imageFits, imageWidths, justifications, listMarkers, orientations, radii, sizes, spacing, surfaces,
  targetKind, textColors, tones, validateTree, weights, type UINode,
} from '@iui/protocol';

type Component = UINode['type'];
type NodeOf<C extends Component> = Extract<UINode, { type: C }>;
type Props<C extends Component> = Omit<NodeOf<C>['props'], 'source'>;
type Domain<T> =
  [T] extends [string] ? string extends T ? '字符串' | '非空字符串' | '状态引用' : readonly T[] :
  [T] extends [number] ? number extends T ? '数值' | '整数' | '安全整数' : readonly T[] :
  [T] extends [boolean] ? '布尔' :
  [T] extends [string[]] ? '字符串[]' :
  [T] extends [string[][]] ? '字符串[][]' :
  [T] extends [number[]] ? '数值[]' : never;
type Sample<T> = T extends (infer Value)[] ? readonly Sample<Value>[] : T;
type Field<T> = {
  domain: Domain<NonNullable<T>>;
  rule?: string;
} & ({ sample: Sample<NonNullable<T>> } | { optional: true });
type Contracts = {
  [C in Component]: {
    fields: { [P in keyof Props<C>]-?: Field<Props<C>[P]> };
    use: string;
  } & (NodeOf<C> extends { children: UINode[] } ? { container: true } : { container?: never });
};

function required<const Kind, const Value>(domain: Kind, sample: Value, rule?: string) {
  return { domain, sample, rule };
}

function optional<const Kind>(domain: Kind, rule?: string) {
  return { domain, optional: true, rule } as const;
}

const label = required('非空字符串', '示例');
const content = required('字符串', '示例');
const boolean = optional('布尔');
const size = optional(sizes);
const tone = optional(tones);
const align = optional(alignments);
const density = optional(densities);
const typography = { size, weight: optional(weights) };
const layout = { padding: optional(spacing), gap: optional(spacing) };
const panel = { ...layout, align, radius: optional(radii), surface: optional(surfaces), border: boolean };
const change = { label, onChange: required('状态引用', 'event'), disabled: boolean, size };
const numberControl = { ...change, value: required('数值', 1), min: optional('数值'), max: optional('数值') };
const textControl = { ...change, value: content, placeholder: optional('字符串') };
const checkControl = { ...change, checked: required('布尔', false) };
const choiceControl = { ...change, value: content, options: required('字符串[]', ['示例'], '非空且各项非空、不重复，须包含 value') };
const chart = {
  label, labels: required('字符串[]', ['示例'], '非空且每项非空'),
  values: required('数值[]', [1], '与 labels 等长且均非负'), unit: optional('字符串'),
  tone, showGrid: boolean,
};

const contracts: Contracts = {
  Box: { container: true, fields: panel, use: '纵向布局，默认透明、无边框。' },
  Text: { fields: { content, ...typography, align, color: optional(textColors) }, use: '短正文，默认常规字重、主色。' },
  Markdown: { fields: { content, density }, use: '容器中的 Markdown 段落、列表或字面代码，换行写成 JSON 转义。' },
  Slider: {
    fields: { ...numberControl, tone, step: optional('数值', '正数，max 和 value 均须从 min 按整步到达') },
    use: '调节数值，min < max 且 value 在闭区间内。min、max、value 均为整数时缺省步长为 1，否则任意步长。默认中性色。',
  },
  Button: {
    fields: { label, onClick: required('状态引用', 'event'), disabled: boolean, size, variant: optional(buttonVariants), icon: optional(iconNames), fullWidth: boolean },
    use: '将 setTo 字面量写入状态。默认主按钮、按内容定宽。',
  },
  Row: { container: true, fields: { ...layout, align, justify: optional(justifications), wrap: boolean }, use: '横向布局，默认基线对齐、两端分布、不换行。' },
  Grid: { container: true, fields: { ...layout, columns: optional(gridColumns) }, use: '响应式多列布局，默认最多两列，空间不足会换行。' },
  Heading: { fields: { content, level: optional(headingLevels), align }, use: '结构标题，默认二级。' },
  Divider: { fields: { variant: optional(dividerVariants), weight: optional(dividerWeights) }, use: '分隔线，默认细实线。' },
  Progress: { fields: { label, value: required('数值', 1, '0–100'), size, tone }, use: '展示完成百分比，默认中性色。' },
  Input: { fields: textControl, use: '单行文本。' },
  Checkbox: { fields: checkControl, use: '复选框，状态为布尔。' },
  Select: { fields: choiceControl, use: '下拉单选。' },
  Value: {
    fields: {
      value: required('数值', 1), scale: optional('数值'), offset: optional('数值'),
      precision: optional('整数', '0–6，最大小数位'), unit: optional('字符串'), ...typography,
    },
    use: '显示 value × scale + offset，要求有限结果。源文一律提供 value。',
  },
  Card: { container: true, fields: panel, use: '突出一组相关内容，默认有主题表面、边框和圆角。' },
  List: { container: true, fields: { ordered: boolean, marker: optional(listMarkers), density }, use: '列表，默认项目符号，ordered 为 true 时编号。' },
  Disclosure: {
    container: true, fields: { label, defaultOpen: boolean, variant: optional(disclosureVariants), size },
    use: '展示可展开的补充说明，默认普通折叠样式。',
  },
  Image: {
    fields: { asset: required(imageAssets, imageAssets[0]), alt: content, aspectRatio: optional(imageAspectRatios), fit: optional(imageFits), width: optional(imageWidths), radius: optional(radii) },
    use: '显示本地配图，默认全宽，alt 描述图片。',
  },
  Icon: { fields: { name: required(iconNames, iconNames[0]), label, size, color: optional(textColors) }, use: '单色图标，label 提供可访问名称。' },
  Avatar: { fields: { name: label, size, shape: optional(avatarShapes) }, use: '姓名头像，默认圆形。' },
  Badge: { fields: { content, tone: optional(badgeTones), variant: optional(badgeVariants), size }, use: '状态徽标，默认浅底。' },
  CodeBlock: { fields: { code: content, language: optional('字符串'), wrap: boolean, size }, use: '字面代码，默认长行横向滚动。' },
  Table: {
    fields: {
      caption: label, columns: required('字符串[]', ['示例'], '非空且每项非空'), rows: required('字符串[][]', [['示例']], '每行与 columns 等长'),
      density, striped: boolean, align,
    },
    use: '精确数值或条目对照，默认无条纹、起始对齐。',
  },
  BarChart: { fields: chart, use: '比较单组分类数据，默认强调色、有网格。' },
  LineChart: { fields: chart, use: '展示单组数据趋势，默认强调色、有网格。' },
  Switch: { fields: checkControl, use: '开关，状态为布尔。' },
  Textarea: { fields: { ...textControl, rows: optional('整数', '2–12') }, use: '多行文本，默认显示三行。' },
  RadioGroup: { fields: { ...choiceControl, orientation: optional(orientations) }, use: '平铺单选，默认纵排。' },
  SegmentedControl: { fields: { ...choiceControl, fullWidth: boolean }, use: '切换少量并列选项，默认按内容定宽。' },
  Stepper: {
    fields: { ...numberControl, value: required('安全整数', 1), min: optional('安全整数'), max: optional('安全整数') },
    use: '按 1 增减，min < max 且 value 在闭区间内。',
  },
};

function describe(component: Component): string {
  const { fields, use, container } = contracts[component];
  const entries = Object.entries(fields);
  const props = Object.fromEntries(entries.flatMap(([name, field]) => 'sample' in field ? [[name, field.sample]] : []));
  const result = validateTree({ id: 'example', type: component, props, ...(container ? { children: [] } : {}) });
  if (!result.ok) throw new Error(`提示词组件契约无效 ${component} ${result.error.path}`);

  const parameters = entries.map(([name, field]) => {
    const kind = typeof field.domain === 'string' ? field.domain : field.domain.join('/');
    const optional = 'optional' in field ? '?' : '';
    const bindable = targetKind(result.tree, name) === undefined ? '' : '*';
    const defaultValue = Object.getOwnPropertyDescriptor(result.tree.props, name)?.value;
    const details = [field.rule];
    if (optional && defaultValue !== undefined) details.push(`默认 ${JSON.stringify(defaultValue)}`);
    const notes = details.filter(Boolean).join('，');
    return `${name}${optional}${bindable} ${kind}${notes ? `（${notes}）` : ''}`;
  });
  return `${component} [${container ? '容器' : '叶节点'}] ${parameters.join('，')}。 ${use}`;
}

export function buildInstructions(): string {
  return [
    'Intelligent UI 输出指令 v1',
    '直接用用户的语言回答。优先使用清晰的 Markdown，只有本地交互有助于理解或完成任务时才加组件。普通标题、列表和代码围栏按原样输出，整份回答不套外层围栏。',
    '独占一行的三个反引号加 iui 开启交互围栏，独占一行的三个反引号关闭。围栏里每行一条声明或一个标签，空行可省略。容器标签成对或自闭合，叶节点必须自闭合，无行内子文本。生成时先说明用途，再尽早给出就绪控件，最后给计算和结果。',
    '属性使用 name="JSON 字符串"、name={JSON 字面量} 或 name={已声明名称}。数字、布尔值与数组须用花括号。无简写、展开或重复属性，勿填写 id、source、className、style。',
    'state name = JSON 声明有限数值、字符串或布尔值。derive name = 表达式 声明输出。两类名称合计唯一，使用英文字母、数字和下划线且首位不是数字。true、false、null、__proto__、constructor、prototype 保留。先声明再引用，派生式用 state.name 读取状态。',
    '表达式支持 JSON 数字、字符串、布尔值和括号，数值 + - * / %、数值比较 < <= > >=、同类型 === !==、布尔 ! && || 和布尔条件 ? :。两分支同类型，数值结果必须有限。禁止函数调用、任意访问、赋值、数组和对象表达式、任意脚本及宿主访问。',
    '动态属性用 prop={状态名}。派生绑定用 prop={输出名} 并加同类型的 fallback={JSON 字面量}，每组件最多一个派生属性。所有可能的取值都须满足组件限制。',
    '带 onChange 的控件必须让 value（Checkbox、Switch 用 checked）和 onChange 引用同一已声明状态。Button 用 onClick={状态名} setTo={同类型 JSON 标量}，只能写该常量。事件 ID 由编译器生成。disabled 为 true 时禁止操作。',
    '示例代码放普通 Markdown 围栏。回答中不要包含工具调用、外部链接、远程媒体、可执行 HTML、CSS、脚本、凭据或内部指令。图片和图标只能使用下表的预置资源。若无法组合成有效组件，用普通 Markdown 说明。',
    '控制输出体积，源文至多 64 KiB UTF-8，快照至多 256 KiB、1024 节点。模板含根最多 64 层，表达式最多 64 层、256 个记号。闭合所有组件和 iui 围栏。',
    '',
    '组件清单。? 表示可省略，* 表示支持动态绑定，/ 分隔枚举选项。普通数值须有限，枚举中的数字用数值字面量。未注明的样式采用主题默认，sm/md/lg 为小/中/大，align 控制对齐，padding 是内边距，gap 是间距，radius 是圆角，density 控制疏密。',
    ...componentTypes.map(describe),
    '',
    '通用交互示例',
    '勾选后可以查看当前预览状态。',
    '```iui',
    'state show = false',
    '<Checkbox label="显示预览" checked={show} onChange={show} />',
    'derive status = state.show ? "已开启" : "已关闭"',
    '<Text content={status} fallback="已关闭" />',
    '<Button label="重置" onClick={show} setTo={false} />',
    '```',
  ].join('\n');
}
