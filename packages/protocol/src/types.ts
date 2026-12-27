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
export const spacing = ['none', ...sizes] as const;
export const alignments = ['start', 'center', 'end'] as const;
export const weights = ['normal', 'medium', 'semibold'] as const;
export const radii = ['none', ...sizes] as const;
export const tones = ['neutral', 'accent'] as const;
export const progressTones = [...tones, 'success', 'warning', 'violet'] as const;
export const valueTones = [...tones, 'success', 'warning'] as const;
export const densities = ['compact', 'regular'] as const;
export const surfaces = ['default', 'subtle', 'success', 'warning'] as const;
export const justifications = [...alignments, 'between'] as const;
export const gridColumns = [1, 2, 3, 4] as const;
export const headingLevels = [1, 2, 3] as const;
export const dividerVariants = ['solid', 'dashed'] as const;
export const dividerWeights = ['thin', 'thick'] as const;
export const listMarkers = ['default', 'none'] as const;
export const disclosureVariants = ['plain', 'card'] as const;
export const imageWidths = ['full', 'half', 'third'] as const;
export const avatarShapes = ['circle', 'square'] as const;
export const badgeVariants = ['soft', 'outline'] as const;
export const buttonVariants = ['primary', 'secondary', 'ghost'] as const;
export const linkVariants = ['plain', 'outline'] as const;
export const orientations = ['horizontal', 'vertical'] as const;
export const textColors = ['primary', 'secondary', 'accent', 'success', 'warning'] as const;
export const stackDirections = ['row', 'column'] as const;
export const tabVariants = ['line', 'pill'] as const;
export const placements = ['top', 'bottom', 'left', 'right'] as const;
export const skeletonLines = [1, 2, 3, 4, 5, 6] as const;
export const alertTones = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
export const imageAssets = Object.freeze(['alpine', 'coast'] as const);
export const imageAspectRatios = Object.freeze(['16:9', '4:3', '1:1'] as const);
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
export const badgeTones = Object.freeze(['neutral', 'success', 'warning', 'info'] as const);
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

type LayoutProps = { padding?: Spacing; gap?: Spacing };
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

type ChangeProps = SizeProps & { label: string; disabled: boolean; onChange: string };
type NumericRangeProps = ChangeProps & { min: number; max: number };
type NumberControlProps = NumericRangeProps & { value: number };
type SteppedProps = { step?: number; prefix?: string; unit?: string };
type TextControlProps = ChangeProps & { value: string; placeholder?: string };
type BooleanControlProps = ChangeProps & { checked: boolean };
type ChoiceControlProps = ChangeProps & { value: string; options: ChoiceOptions };
type PlacementProps = { placement?: (typeof placements)[number] };
type ChartProps = ToneProps & { label: string; labels: string[]; values: number[]; unit?: string; showGrid?: boolean };

export type UINode =
  | ContainerNode<'Box', BoxProps>
  | ContainerNode<'Row', LayoutProps & AlignmentProps & { justify?: (typeof justifications)[number]; wrap?: boolean }>
  | ContainerNode<'Grid', LayoutProps & { columns?: (typeof gridColumns)[number] }>
  | ContainerNode<'Card', BoxProps & { title?: string }>
  | ContainerNode<'List', DensityProps & { ordered: boolean; marker?: (typeof listMarkers)[number] }>
  | ContainerNode<'Disclosure', SizeProps & { label: string; defaultOpen: boolean; variant?: (typeof disclosureVariants)[number] }>
  | ContainerNode<'Show', { when: boolean }>
  | ContainerNode<'Carousel', { label: string; columns?: (typeof gridColumns)[number]; gap?: Spacing }>
  | ContainerNode<'Stack', LayoutProps & AlignmentProps & { direction: (typeof stackDirections)[number]; justify?: (typeof justifications)[number]; wrap?: boolean }>
  | ContainerNode<'ScrollArea', { label: string; height: (typeof sizes)[number] }>
  | ContainerNode<'AspectRatio', { ratio: ImageAspectRatio }>
  | ContainerNode<'Tabs', ChoiceControlProps & { variant?: (typeof tabVariants)[number] }>
  | ContainerNode<'Popover', PlacementProps & { label: string; title?: string }>
  | ContainerNode<'Dialog', SizeProps & { label: string; title: string; description?: string }>
  | LeafNode<'Spacer', SizeProps & { orientation?: (typeof orientations)[number]; grow?: boolean }>
  | LeafNode<'Text', TypeStyleProps & AlignmentProps & { content: string; color?: TextColor }>
  | LeafNode<'Markdown', DensityProps & { content: string }>
  | LeafNode<'Slider', NumberControlProps & SteppedProps & ToneProps & { showBounds?: boolean }>
  | LeafNode<'Stepper', NumberControlProps>
  | LeafNode<'NumberInput', NumberControlProps & SteppedProps>
  | LeafNode<'RangeSlider', NumericRangeProps & SteppedProps & ToneProps & { value: number[]; showBounds?: boolean }>
  | LeafNode<'Button', SizeProps & { label: string; disabled: boolean; onClick: string; variant?: (typeof buttonVariants)[number]; icon?: IconName; fullWidth?: boolean }>
  | LeafNode<'CopyButton', SizeProps & { text: string; label?: string; variant?: (typeof buttonVariants)[number]; icon?: IconName; disabled?: boolean }>
  | LeafNode<'Link', SizeProps & { label: string; href: string; variant?: (typeof linkVariants)[number] }>
  | LeafNode<'Heading', AlignmentProps & { content: string; level?: (typeof headingLevels)[number] }>
  | LeafNode<'Divider', { variant?: (typeof dividerVariants)[number]; weight?: (typeof dividerWeights)[number] }>
  | LeafNode<'Progress', SizeProps & { label: string; value: number; tone?: (typeof progressTones)[number]; showLabel?: boolean }>
  | LeafNode<'Input', TextControlProps>
  | LeafNode<'Textarea', TextControlProps & { rows?: number; monospace?: boolean }>
  | LeafNode<'Checkbox', BooleanControlProps & { description?: string; strikeThrough?: boolean }>
  | LeafNode<'Switch', BooleanControlProps>
  | LeafNode<'Select', ChoiceControlProps>
  | LeafNode<'RadioGroup', ChoiceControlProps & { orientation?: (typeof orientations)[number] }>
  | LeafNode<'SegmentedControl', ChoiceControlProps & { fullWidth?: boolean }>
  | LeafNode<'Combobox', ChoiceControlProps & { placeholder?: string }>
  | LeafNode<'MultiSelect', ChangeProps & { value: string[]; options: ChoiceOptions; placeholder?: string }>
  | LeafNode<'DatePicker', ChangeProps & { value: string; min?: string; max?: string }>
  | LeafNode<'Image', RadiusProps & { asset: ImageAsset; alt: string; aspectRatio: ImageAspectRatio; fit: ImageFit; width?: (typeof imageWidths)[number]; loading?: (typeof imageLoadings)[number] }>
  | LeafNode<'Icon', SizeProps & { name: IconName; label: string; color?: TextColor; tile?: boolean }>
  | LeafNode<'Avatar', SizeProps & { name: string; shape?: (typeof avatarShapes)[number] }>
  | LeafNode<'Badge', SizeProps & { content: string; tone: BadgeTone; variant?: (typeof badgeVariants)[number]; dot?: boolean }>
  | LeafNode<'CodeBlock', SizeProps & { code: string; language?: string; wrap?: boolean }>
  | LeafNode<'Formula', SizeProps & { expression: string; inline?: boolean }>
  | LeafNode<'Tooltip', PlacementProps & { label: string; content: string }>
  | LeafNode<'Spinner', SizeProps & ToneProps & { label: string }>
  | LeafNode<'Skeleton', SizeProps & { label: string; lines?: (typeof skeletonLines)[number]; animate?: boolean }>
  | LeafNode<'Alert', { content: string; title?: string; tone?: (typeof alertTones)[number] }>
  | LeafNode<'Table', DensityProps & AlignmentProps & { caption: string; columns: string[]; rows: string[][]; striped?: boolean; columnAligns?: (typeof alignments)[number][]; emphasisColumn?: number; sortable?: boolean }>
  | LeafNode<'BarChart', ChartProps>
  | LeafNode<'AreaChart', ChartProps>
  | LeafNode<'LineChart', ChartProps & { seriesName?: string; compareName?: string; compareValues?: number[] }>
  | LeafNode<'ScatterChart', ToneProps & { label: string; labels: string[]; xValues: number[]; yValues: number[]; xLabel?: string; yLabel?: string; showGrid?: boolean }>
  | LeafNode<'DonutChart', SizeProps & { label: string; labels: string[]; values: number[]; unit?: string }>
  | LeafNode<'Diagram', ToneProps & { label: string; levels: string[][]; edges: string[][] }>
  | LeafNode<'GeoMap', ToneProps & { label: string; labels: string[]; latitudes: number[]; longitudes: number[] }>
  | LeafNode<'Value', TypeStyleProps & { value?: number; source?: string; scale: number; offset: number; unit?: string; precision?: number; prefix?: string; tone?: (typeof valueTones)[number]; emphasis?: boolean }>;

export type UIEvent =
  | { type: 'change'; nodeId: string; eventId: string; value: number }
  | { type: 'input'; nodeId: string; eventId: string; value: string }
  | { type: 'check'; nodeId: string; eventId: string; value: boolean }
  | { type: 'select'; nodeId: string; eventId: string; value: string }
  | { type: 'range'; nodeId: string; eventId: string; value: number[] }
  | { type: 'multiSelect'; nodeId: string; eventId: string; value: string[] }
  | { type: 'click'; nodeId: string; eventId: string };

export type Diagnostic = { path: string; message: string; nodeId?: string };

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
};

export type DynamicView = {
  id: string;
  parentId: string;
  index: number;
  source: string;
  templates: ViewTemplate[];
};

export type ProgramSnapshot = {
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
    | { value?: never; action: { source: string; writes: string[] } }
  )>;
};
