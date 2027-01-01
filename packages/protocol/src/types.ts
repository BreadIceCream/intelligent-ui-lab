export const componentTypes = Object.freeze([
  'Box', 'Text', 'Markdown', 'Slider', 'Button',
  'Row', 'Grid', 'Heading', 'Divider', 'Progress', 'Input', 'Checkbox', 'Select', 'Value',
  'Card', 'List', 'Disclosure', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Table', 'BarChart', 'LineChart',
  'Switch', 'Textarea', 'RadioGroup', 'SegmentedControl', 'Stepper',
  'DatePicker', 'CopyButton', 'Link', 'Show', 'Carousel', 'Formula', 'DonutChart', 'Diagram', 'GeoMap',
  'Stack', 'Spacer', 'ScrollArea', 'AspectRatio', 'NumberInput', 'RangeSlider', 'Combobox', 'MultiSelect', 'Tabs',
  'Tooltip', 'Popover', 'Dialog', 'Spinner', 'Skeleton', 'Alert', 'AreaChart', 'ScatterChart',
] as const);

export const sizes = ['sm', 'md', 'lg'] as const;
export const spacing = ['none', 'xs', ...sizes, 'xl'] as const;
export const alignments = ['start', 'center', 'end'] as const;
export const flexAlignments = [...alignments, 'stretch', 'baseline'] as const;
export const weights = ['normal', 'medium', 'semibold', 'bold'] as const;
export const radii = ['none', ...sizes, 'xl'] as const;
export const tones = Object.freeze(['neutral', 'accent', 'success', 'warning', 'info', 'danger'] as const);
export const progressTones = [...tones, 'violet'] as const;
export const valueTones = tones;
export const strokeWidths = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;
export const iconFills = ['none', 'currentColor'] as const;
export const pointSizes = [3, 4, 5, 6, 7, 8] as const;
export const decorations = ['none', 'underline', 'line-through'] as const;
export const inputModes = ['text', 'numeric', 'decimal', 'email', 'tel', 'url', 'search'] as const;
export const verticalAlignments = ['top', 'middle', 'bottom'] as const;
export const densities = ['compact', 'regular'] as const;
export const surfaces = ['default', 'subtle', 'success', 'warning', 'accent', 'info', 'danger'] as const;
export const justifications = [...alignments, 'between', 'around', 'evenly'] as const;
export const gridColumns = [1, 2, 3, 4] as const;
export const headingLevels = [1, 2, 3] as const;
export const dividerVariants = ['solid', 'dashed'] as const;
export const dividerWeights = ['thin', 'thick'] as const;
export const listMarkers = ['default', 'none'] as const;
export const disclosureVariants = ['plain', 'card'] as const;
export const imageWidths = ['full', 'half', 'third'] as const;
export const avatarShapes = ['circle', 'square'] as const;
export const badgeVariants = ['soft', 'outline', 'solid'] as const;
export const buttonVariants = ['primary', 'secondary', 'ghost'] as const;
export const linkVariants = ['plain', 'outline'] as const;
export const orientations = ['horizontal', 'vertical'] as const;
export const textColors = ['primary', 'secondary', 'accent', 'success', 'warning', 'info', 'danger'] as const;
export const stackDirections = ['row', 'column'] as const;
export const tabVariants = ['line', 'pill'] as const;
export const placements = ['top', 'bottom', 'left', 'right'] as const;
export const skeletonLines = [1, 2, 3, 4, 5, 6] as const;
export const alertTones = Object.freeze(['neutral', 'success', 'warning', 'info', 'danger', 'accent'] as const);
export const imageAssets = Object.freeze(['alpine', 'coast'] as const);
export const imageAspectRatios = Object.freeze(['16:9', '4:3', '1:1', '3:2', '2:3', '3:4', '9:16'] as const);
export const imageFits = Object.freeze(['cover', 'contain'] as const);
export const imageLoadings = ['eager', 'lazy'] as const;
export const iconNames = Object.freeze([
  'calendar', 'clock', 'location', 'mountain', 'star', 'check', 'coffee', 'heart',
  'flask', 'target', 'wallet', 'settings', 'info', 'chart', 'shield', 'copy', 'reset',
  'play', 'code', 'external',
  'plus', 'minus', 'search', 'filter', 'download', 'upload', 'trash', 'edit', 'send', 'user',
  'users', 'mail', 'bell', 'globe', 'bookmark', 'lock', 'eye', 'arrow-right', 'arrow-left', 'chevron-down',
  'check-circle', 'alert-circle', 'bar-chart', 'trending-up', 'sun', 'moon', 'zap', 'book', 'home', 'tag',
] as const);
export const badgeTones = alertTones;
export type Spacing = (typeof spacing)[number];
export type TextColor = (typeof textColors)[number];
export type ImageAsset = (typeof imageAssets)[number];
export type ImageAspectRatio = (typeof imageAspectRatios)[number];
export type ImageFit = (typeof imageFits)[number];
export type IconName = (typeof iconNames)[number];
export type BadgeTone = (typeof badgeTones)[number];
export type ChoiceOption = { label: string; value: string };
export type ChoiceOptions = string[] | ChoiceOption[];
type ComponentType = (typeof componentTypes)[number];

type LeafNode<Type extends ComponentType, Props> = {
  id: string;
  type: Type;
  props: Props;
  children?: never;
};

type LayoutProps = { padding?: Spacing; paddingX?: Spacing; paddingY?: Spacing; gap?: Spacing; grow?: boolean };
type AxisGaps = { rowGap?: Spacing; columnGap?: Spacing };
type FlexProps = LayoutProps & AxisGaps & {
  align?: (typeof flexAlignments)[number];
  justify?: (typeof justifications)[number];
};
type SizeProps = { size?: (typeof sizes)[number] };
type AlignmentProps = { align?: (typeof alignments)[number] };
type RadiusProps = { radius?: (typeof radii)[number] };
type ToneProps = { tone?: (typeof tones)[number] };
type DensityProps = { density?: (typeof densities)[number] };
type TypeStyleProps = SizeProps & { weight?: (typeof weights)[number] };
type BoxProps = LayoutProps & AlignmentProps & RadiusProps & { surface?: (typeof surfaces)[number]; border?: boolean };

type ContainerNode<Type extends ComponentType, Props> = {
  id: string;
  type: Type;
  props: Props;
  children: UINode[];
};

type ChangeProps = SizeProps & { label: string; disabled: boolean; onChange: string; description?: string };
type ButtonProps = SizeProps & ToneProps & RadiusProps & {
  variant?: (typeof buttonVariants)[number]; icon?: IconName; fullWidth?: boolean;
};
type NumericRangeProps = ChangeProps & { min: number; max: number };
type NumberControlProps = NumericRangeProps & { value: number };
type SteppedProps = { step?: number; prefix?: string; unit?: string };
type TextControlProps = ChangeProps & RadiusProps & {
  value: string; placeholder?: string; inputMode?: (typeof inputModes)[number];
};
type BooleanControlProps = ChangeProps & { checked: boolean };
type ChoiceControlProps = ChangeProps & { value: string; options: ChoiceOptions };
type PlacementProps = RadiusProps & { placement?: (typeof placements)[number] };
type ChartDetails = { defaultOpen?: boolean };
type TrendProps = { showDots?: boolean; strokeWidth?: (typeof strokeWidths)[number] };
type ChartProps = ToneProps & ChartDetails & { label: string; labels: string[]; values: number[]; unit?: string; showGrid?: boolean };

export type UINode =
  | ContainerNode<'Box', BoxProps>
  | ContainerNode<'Row', FlexProps & { wrap?: boolean }>
  | ContainerNode<'Grid', LayoutProps & AxisGaps & { columns?: (typeof gridColumns)[number] }>
  | ContainerNode<'Card', BoxProps & { title?: string }>
  | ContainerNode<'List', DensityProps & { gap?: Spacing; ordered: boolean; marker?: (typeof listMarkers)[number] }>
  | ContainerNode<'Disclosure', SizeProps & RadiusProps & { label: string; defaultOpen: boolean; variant?: (typeof disclosureVariants)[number] }>
  | ContainerNode<'Show', { when: boolean }>
  | ContainerNode<'Carousel', { label: string; columns?: (typeof gridColumns)[number]; gap?: Spacing }>
  | ContainerNode<'Stack', FlexProps & { direction: (typeof stackDirections)[number]; wrap?: boolean }>
  | ContainerNode<'ScrollArea', RadiusProps & { label: string; height: (typeof sizes)[number] }>
  | ContainerNode<'AspectRatio', RadiusProps & { ratio: ImageAspectRatio }>
  | ContainerNode<'Tabs', ChoiceControlProps & { fullWidth?: boolean; variant?: (typeof tabVariants)[number] }>
  | ContainerNode<'Popover', PlacementProps & { label: string; title?: string }>
  | ContainerNode<'Dialog', SizeProps & RadiusProps & { label: string; title: string; description?: string }>
  | LeafNode<'Spacer', SizeProps & { orientation?: (typeof orientations)[number]; grow?: boolean }>
  | LeafNode<'Text', TypeStyleProps & AlignmentProps & { content: string; color?: TextColor; italic?: boolean; decoration?: (typeof decorations)[number] }>
  | LeafNode<'Markdown', DensityProps & { content: string }>
  | LeafNode<'Slider', NumberControlProps & SteppedProps & ToneProps & { showBounds?: boolean }>
  | LeafNode<'Stepper', NumberControlProps & RadiusProps>
  | LeafNode<'NumberInput', NumberControlProps & SteppedProps & RadiusProps>
  | LeafNode<'RangeSlider', NumericRangeProps & SteppedProps & ToneProps & { value: number[]; showBounds?: boolean }>
  | LeafNode<'Button', ButtonProps & { label: string; disabled: boolean; onClick: string }>
  | LeafNode<'CopyButton', ButtonProps & { text: string; label?: string; disabled?: boolean }>
  | LeafNode<'Link', SizeProps & { label: string; href: string; variant?: (typeof linkVariants)[number] }>
  | LeafNode<'Heading', AlignmentProps & { content: string; color?: TextColor; weight?: (typeof weights)[number]; level?: (typeof headingLevels)[number] }>
  | LeafNode<'Divider', { orientation?: (typeof orientations)[number]; variant?: (typeof dividerVariants)[number]; weight?: (typeof dividerWeights)[number] }>
  | LeafNode<'Progress', SizeProps & { label: string; value: number; tone?: (typeof progressTones)[number]; showLabel?: boolean }>
  | LeafNode<'Input', TextControlProps>
  | LeafNode<'Textarea', TextControlProps & { rows?: number; monospace?: boolean }>
  | LeafNode<'Checkbox', BooleanControlProps & { strikeThrough?: boolean }>
  | LeafNode<'Switch', BooleanControlProps>
  | LeafNode<'Select', ChoiceControlProps & RadiusProps>
  | LeafNode<'RadioGroup', ChoiceControlProps & { orientation?: (typeof orientations)[number] }>
  | LeafNode<'SegmentedControl', ChoiceControlProps & { fullWidth?: boolean }>
  | LeafNode<'Combobox', ChoiceControlProps & RadiusProps & { placeholder?: string }>
  | LeafNode<'MultiSelect', ChangeProps & RadiusProps & { value: string[]; options: ChoiceOptions; placeholder?: string }>
  | LeafNode<'DatePicker', ChangeProps & RadiusProps & { value: string; min?: string; max?: string }>
  | LeafNode<'Image', RadiusProps & { border?: boolean; asset: ImageAsset; alt: string; aspectRatio: ImageAspectRatio; fit: ImageFit; width?: (typeof imageWidths)[number]; loading?: (typeof imageLoadings)[number] }>
  | LeafNode<'Icon', SizeProps & {
      label: string; color?: TextColor; tile?: boolean;
      name?: IconName; d?: string; viewBox?: string; fill?: (typeof iconFills)[number]; strokeWidth?: (typeof strokeWidths)[number];
    }>
  | LeafNode<'Avatar', SizeProps & ToneProps & { name: string; shape?: (typeof avatarShapes)[number] }>
  | LeafNode<'Badge', SizeProps & RadiusProps & { content: string; tone: BadgeTone; variant?: (typeof badgeVariants)[number]; dot?: boolean }>
  | LeafNode<'CodeBlock', SizeProps & RadiusProps & { code: string; language?: string; wrap?: boolean }>
  | LeafNode<'Formula', SizeProps & { color?: TextColor; expression: string; inline?: boolean }>
  | LeafNode<'Tooltip', PlacementProps & { label: string; content: string }>
  | LeafNode<'Spinner', SizeProps & ToneProps & { label: string }>
  | LeafNode<'Skeleton', SizeProps & RadiusProps & { label: string; lines?: (typeof skeletonLines)[number]; animate?: boolean }>
  | LeafNode<'Alert', RadiusProps & { content: string; title?: string; tone?: (typeof alertTones)[number] }>
  | LeafNode<'Table', DensityProps & AlignmentProps & RadiusProps & { border?: boolean; verticalAlign?: (typeof verticalAlignments)[number]; caption: string; columns: string[]; rows: string[][]; striped?: boolean; columnAligns?: (typeof alignments)[number][]; emphasisColumn?: number; sortable?: boolean }>
  | LeafNode<'BarChart', ChartProps & { orientation?: (typeof orientations)[number] }>
  | LeafNode<'AreaChart', ChartProps & TrendProps>
  | LeafNode<'LineChart', ChartProps & TrendProps & { seriesName?: string; compareName?: string; compareValues?: number[] }>
  | LeafNode<'ScatterChart', ToneProps & ChartDetails & { pointSize?: (typeof pointSizes)[number]; label: string; labels: string[]; xValues: number[]; yValues: number[]; xLabel?: string; yLabel?: string; showGrid?: boolean }>
  | LeafNode<'DonutChart', SizeProps & { showTotal?: boolean; showPercentage?: boolean; label: string; labels: string[]; values: number[]; unit?: string }>
  | LeafNode<'Diagram', ToneProps & ChartDetails & RadiusProps & { gap?: Spacing; label: string; levels: string[][]; edges: string[][] }>
  | LeafNode<'GeoMap', ToneProps & { showCoordinates?: boolean; label: string; labels: string[]; latitudes: number[]; longitudes: number[] }>
  | LeafNode<'Value', TypeStyleProps & AlignmentProps & { value?: number; source?: string; scale: number; offset: number; unit?: string; precision?: number; prefix?: string; tone?: (typeof valueTones)[number]; emphasis?: boolean }>;

export type UIEvent =
  | { type: 'change'; nodeId: string; eventId: string; value: number }
  | { type: 'input'; nodeId: string; eventId: string; value: string }
  | { type: 'check'; nodeId: string; eventId: string; value: boolean }
  | { type: 'select'; nodeId: string; eventId: string; value: string }
  | { type: 'range'; nodeId: string; eventId: string; value: number[] }
  | { type: 'multiSelect'; nodeId: string; eventId: string; value: string[] }
  | { type: 'click'; nodeId: string; eventId: string };

export type ValidationDiagnosticReason =
  | { code: 'validate.enum'; choices: readonly (string | number)[] }
  | { code: 'validate.string' | 'validate.nonempty-string' | 'validate.boolean' | 'validate.finite-number' |
      'validate.safe-integer' | 'validate.array' | 'validate.nonnegative-number' | 'validate.nonempty-array' |
      'validate.series-length' | 'validate.table-row-length' | 'validate.tab-panel-count' | 'validate.bound-order' |
      'validate.percent-range' | 'validate.value-range' | 'validate.choice-value' | 'validate.positive-step' |
      'validate.date' | 'validate.date-range' | 'validate.program-limit' };
export type Diagnostic = { path: string; message: string; nodeId?: string; reason?: ValidationDiagnosticReason };

export type ValidationResult = { ok: true; tree: UINode } | { ok: false; error: Diagnostic };

export type Scalar = string | number | boolean;
export type StateValue = Scalar | StateValue[] | { [key: string]: StateValue };
export type CollectionKind = 'number[]' | 'string[]' | 'string[][]' | 'option[]';
export type CollectionValue = number[] | string[] | string[][] | ChoiceOption[];

export type ViewTemplate = {
  type: UINode['type'];
  props: Record<string, unknown>;
  dynamic: string[];
  writes?: string[];
  transaction?: true;
};

export type DynamicView = {
  id: string;
  parentId: string;
  index: number;
  source: string;
  templates: ViewTemplate[];
};

/** 仅供编译期检查、源码定位与修复审核。 */
export type ProgramPlan = {
  schemaVersion: 1;
  answerId: string;
  version: number;
  states: Record<string, StateValue>;
  source: string;
  outputs: string[];
  root: UINode;
  views?: DynamicView[];
  targets: Array<
    | { nodeId: string; prop: string; state: string; output?: never }
    | { nodeId: string; prop: string; output: string; state?: never }
  >;
  bindings: Array<{ nodeId: string; eventId: string; state: string } & (
    | { value?: Scalar; action?: never }
    | { value?: never; action: { source: string; writes: string[]; transaction?: true } }
  )>;
};

/** 权限清单没有属性值、父子关系和插入点。界面只能由程序执行产生。 */
export type ComponentGrant = { type: UINode['type']; fields: string[] };
export type StaticGrant = ComponentGrant & { id: string; read?: string };
export type RegionGrant = { id: string; sites: (ComponentGrant & { writes?: string[]; transaction?: true })[] };
export type ProgramSnapshot = {
  schemaVersion: 2;
  answerId: string;
  version: number;
  states: Record<string, StateValue>;
  /** 同步 JavaScript 函数体。返回命名输出与完整 $ui 树，事件调用只返回授权状态。 */
  source: string;
  outputs: string[];
  collections: Record<string, CollectionKind | 'stringOption[]'>;
  bindings: ProgramPlan['bindings'];
  sites: StaticGrant[];
  regions: RegionGrant[];
};
