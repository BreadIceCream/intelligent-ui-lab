import {
  Avatar, Badge, BarChart, Box, BusinessCopyScope, Button, Card, Checkbox, CodeBlock, Disclosure, Divider, Grid, Heading, Icon,
  Image, Input, LineChart, List, Markdown, Progress, RadioGroup, Row, SegmentedControl, Select, Slider,
  Stepper, Switch, Table, Text, Textarea, Value,
  Carousel, CopyButton, DatePicker, Diagram, DonutChart, Formula, GeoMap, Link, Show,
  Alert, AreaChart, AspectRatio, Combobox, Dialog, MultiSelect, NumberInput, Popover, RangeSlider,
  ScatterChart, ScrollArea, Skeleton, Spacer, Spinner, Stack, Tabs, Tooltip,
} from '@iui/components';
import { componentMetadata, type UIEvent, type UINode } from '@iui/protocol';
import { Component, createContext, memo, use, useMemo, type ReactElement } from 'react';

type EventHandler = (event: UIEvent) => void;
type NodeType = UINode['type'];
type NodeOfType<Type extends NodeType> = Extract<UINode, { type: Type }>;
type RenderContext = { onEvent: EventHandler; numericValues?: ReadonlyMap<string, number> };
type RendererRegistry = {
  [Type in NodeType]: (node: NodeOfType<Type>, context: RenderContext) => ReactElement;
};
const NumericValues = createContext<ReadonlyMap<string, number>>(new Map());

type DisplayBoundaryProps = { node: UINode; sourceValue?: number; children: ReactElement };
type DisplayBoundaryState = { node: UINode; sourceValue?: number; failed: boolean };

class DisplayBoundary extends Component<DisplayBoundaryProps, DisplayBoundaryState> {
  state: DisplayBoundaryState = { node: this.props.node, sourceValue: this.props.sourceValue, failed: false };

  static getDerivedStateFromError(): Pick<DisplayBoundaryState, 'failed'> {
    return { failed: true };
  }

  static getDerivedStateFromProps({ node, sourceValue }: DisplayBoundaryProps, previous: DisplayBoundaryState) {
    if (node === previous.node && Object.is(sourceValue, previous.sourceValue)) return null;
    return { node, sourceValue, failed: false };
  }

  render() {
    return this.state.failed
      ? <p className="iui-text" data-color="secondary" data-size="sm" role="status">此处内容暂时无法显示。</p>
      : this.props.children;
  }
}

function renderChildren(children: UINode[], { onEvent }: RenderContext) {
  return children.map((child) => <RenderNode key={child.id} node={child} onEvent={onEvent} />);
}

function panelProps({ padding, gap, align, radius, surface, border }: NodeOfType<'Box'>['props']) {
  return { padding, gap, align, radius, surface, border };
}

function numericControlProps({ id, props }: NodeOfType<'Slider' | 'Stepper' | 'NumberInput'>, { onEvent }: RenderContext) {
  return {
    label: props.label,
    min: props.min,
    max: props.max,
    value: props.value,
    disabled: props.disabled,
    size: props.size,
    onChange: (value: number) => onEvent({ type: 'change', nodeId: id, eventId: props.onChange, value }),
  };
}

function textControlProps({ id, props }: NodeOfType<'Input' | 'Textarea'>, { onEvent }: RenderContext) {
  return {
    label: props.label,
    value: props.value,
    placeholder: props.placeholder,
    disabled: props.disabled,
    size: props.size,
    onChange: (value: string) => onEvent({ type: 'input', nodeId: id, eventId: props.onChange, value }),
  };
}

function booleanControlProps({ id, props }: NodeOfType<'Checkbox' | 'Switch'>, { onEvent }: RenderContext) {
  return {
    checked: props.checked, label: props.label, disabled: props.disabled, size: props.size,
    onChange: (value: boolean) => onEvent({ type: 'check', nodeId: id, eventId: props.onChange, value }),
  };
}

function choiceControlProps(
  { id, props }: NodeOfType<'Select' | 'RadioGroup' | 'SegmentedControl' | 'Combobox' | 'Tabs'>,
  { onEvent }: RenderContext,
) {
  return {
    label: props.label,
    value: props.value,
    options: props.options,
    disabled: props.disabled,
    size: props.size,
    onChange: (value: string) => onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value }),
  };
}

type ValueProps = NodeOfType<'Value'>['props'];

function renderValue({ props, value }: { props: ValueProps; value: number | undefined }) {
  if (value === undefined) throw new Error('Value 缺少已校验的数值来源');

  return (
    <Value
      value={value * props.scale + props.offset}
      unit={props.unit}
      precision={props.precision}
      tone={props.tone}
      prefix={props.prefix}
      emphasis={props.emphasis}
      size={props.size}
      weight={props.weight}
    />
  );
}

const NumericReadout = memo(renderValue);

function ValueNode({ node }: { node: NodeOfType<'Value'> }) {
  // 数值来源可能位于另一棵未改变的子树中。
  const { props } = node;
  const value = props.source === undefined ? props.value : use(NumericValues).get(props.source);
  return (
    <DisplayBoundary node={node} sourceValue={value}>
      <NumericReadout props={props} value={value} />
    </DisplayBoundary>
  );
}

export const rendererRegistry: RendererRegistry = {
  Stack: ({ props, children }, context) =>
    <Stack direction={props.direction} gap={props.gap} padding={props.padding} align={props.align} justify={props.justify} wrap={props.wrap}>{renderChildren(children, context)}</Stack>,
  ScrollArea: ({ props, children }, context) =>
    <ScrollArea label={props.label} height={props.height}>{renderChildren(children, context)}</ScrollArea>,
  AspectRatio: ({ props, children }, context) =>
    <AspectRatio ratio={props.ratio}>{renderChildren(children, context)}</AspectRatio>,
  Spacer: ({ props }) => <Spacer size={props.size} orientation={props.orientation} grow={props.grow} />,
  Popover: ({ props, children }, context) =>
    <Popover label={props.label} title={props.title} placement={props.placement}>{renderChildren(children, context)}</Popover>,
  Dialog: ({ props, children }, context) =>
    <Dialog label={props.label} title={props.title} description={props.description} size={props.size}>{renderChildren(children, context)}</Dialog>,
  Tooltip: ({ props }) => <Tooltip label={props.label} content={props.content} placement={props.placement} />,
  Alert: ({ props }) => <Alert content={props.content} title={props.title} tone={props.tone} />,
  Spinner: ({ props }) => <Spinner label={props.label} size={props.size} tone={props.tone} />,
  Skeleton: ({ props }) =>
    <Skeleton label={props.label} lines={props.lines} size={props.size} animate={props.animate} />,
  AreaChart: ({ props }) =>
    <AreaChart label={props.label} labels={props.labels} values={props.values} unit={props.unit} tone={props.tone} showGrid={props.showGrid} />,
  ScatterChart: ({ props }) =>
    <ScatterChart label={props.label} labels={props.labels} xValues={props.xValues} yValues={props.yValues} xLabel={props.xLabel} yLabel={props.yLabel} tone={props.tone} showGrid={props.showGrid} />,
  Carousel: ({ props, children }, context) => (
    <Carousel label={props.label} columns={props.columns} gap={props.gap}>{renderChildren(children, context)}</Carousel>
  ),
  Show: ({ props, children }, context) => <Show when={props.when}>{renderChildren(children, context)}</Show>,
  CopyButton: ({ props }) => <CopyButton text={props.text} label={props.label} size={props.size}
      variant={props.variant} icon={props.icon} disabled={props.disabled} />,
  Link: ({ props }) => <Link href={props.href} label={props.label} size={props.size}
      variant={props.variant} />,
  Formula: ({ props }) => <Formula expression={props.expression} inline={props.inline} size={props.size} />,
  DonutChart: ({ props }) => <DonutChart label={props.label} labels={props.labels} values={props.values}
      unit={props.unit} size={props.size} />,
  Diagram: ({ props }) => <Diagram label={props.label} levels={props.levels} edges={props.edges}
      tone={props.tone} />,
  GeoMap: ({ props }) => <GeoMap label={props.label} labels={props.labels} latitudes={props.latitudes}
      longitudes={props.longitudes} tone={props.tone} />,
  DatePicker: ({ id, props }, { onEvent }) => (
    <DatePicker label={props.label} value={props.value} min={props.min}
      max={props.max} size={props.size} disabled={props.disabled} onChange={(value) => onEvent({ type: 'input', nodeId: id, eventId: props.onChange, value })} />
  ),
  Box: ({ props, children }, context) => <Box {...panelProps(props)}>{renderChildren(children, context)}</Box>,
  Card: ({ props, children }, context) => (
    <Card {...panelProps(props)} title={props.title}>{renderChildren(children, context)}</Card>
  ),
  Row: ({ props, children }, context) => (
    <Row padding={props.padding} gap={props.gap} align={props.align} justify={props.justify} wrap={props.wrap}>
      {renderChildren(children, context)}
    </Row>
  ),
  Grid: ({ props, children }, context) => (
    <Grid padding={props.padding} gap={props.gap} columns={props.columns}>
      {renderChildren(children, context)}
    </Grid>
  ),
  List: ({ props, children }, context) => (
    <List ordered={props.ordered} density={props.density} marker={props.marker}>
      {renderChildren(children, context)}
    </List>
  ),
  Disclosure: ({ props, children }, context) => (
    <Disclosure label={props.label} defaultOpen={props.defaultOpen} variant={props.variant} size={props.size}>
      {renderChildren(children, context)}
    </Disclosure>
  ),
  Text: ({ props }) => (
    <Text content={props.content} color={props.color} size={props.size} weight={props.weight} align={props.align} />
  ),
  Markdown: ({ props }) => <Markdown content={props.content} density={props.density} />,
  Heading: ({ props }) => <Heading content={props.content} level={props.level} align={props.align} />,
  Divider: ({ props }) => <Divider variant={props.variant} weight={props.weight} />,
  Progress: ({ props }) => <Progress label={props.label} value={props.value} size={props.size}
      tone={props.tone} showLabel={props.showLabel} />,
  Image: ({ props }) => (
    <Image
      asset={props.asset}
      alt={props.alt}
      aspectRatio={props.aspectRatio}
      fit={props.fit}
      loading={props.loading}
      radius={props.radius}
      width={props.width}
    />
  ),
  Icon: ({ props }) => <Icon name={props.name} label={props.label} color={props.color}
      size={props.size} tile={props.tile} />,
  Avatar: ({ props }) => <Avatar name={props.name} size={props.size} shape={props.shape} />,
  Badge: ({ props }) => <Badge content={props.content} tone={props.tone} variant={props.variant}
      size={props.size} dot={props.dot} />,
  CodeBlock: ({ props }) => (
    <CodeBlock code={props.code} language={props.language} wrap={props.wrap} size={props.size} />
  ),
  Table: ({ props }) => <Table caption={props.caption} columns={props.columns} rows={props.rows}
      density={props.density} striped={props.striped} align={props.align}
      columnAligns={props.columnAligns} emphasisColumn={props.emphasisColumn} sortable={props.sortable} />,
  BarChart: ({ props }) => (
    <BarChart
      label={props.label}
      labels={props.labels}
      values={props.values}
      unit={props.unit}
      tone={props.tone}
      showGrid={props.showGrid}
    />
  ),
  LineChart: ({ props }) => <LineChart label={props.label} labels={props.labels} values={props.values}
      unit={props.unit} tone={props.tone} showGrid={props.showGrid}
      seriesName={props.seriesName} compareName={props.compareName} compareValues={props.compareValues} />,
  Value: ({ props }, { numericValues }) => renderValue({
    props,
    value: props.source === undefined ? props.value : numericValues?.get(props.source),
  }),
  Slider: (node, context) => (
    <Slider {...numericControlProps(node, context)} tone={node.props.tone} step={node.props.step}
      prefix={node.props.prefix} unit={node.props.unit} showBounds={node.props.showBounds} />
  ),
  Stepper: (node, context) => <Stepper {...numericControlProps(node, context)} />,
  NumberInput: (node, context) => (
    <NumberInput {...numericControlProps(node, context)} step={node.props.step} prefix={node.props.prefix} unit={node.props.unit} />
  ),
  RangeSlider: ({ id, props }, { onEvent }) => (
    <RangeSlider min={props.min} max={props.max} step={props.step} value={props.value} disabled={props.disabled}
      label={props.label} size={props.size} tone={props.tone} showBounds={props.showBounds} unit={props.unit} prefix={props.prefix}
      onChange={value => onEvent({ type: 'range', nodeId: id, eventId: props.onChange, value })} />
  ),
  MultiSelect: ({ id, props }, { onEvent }) => (
    <MultiSelect label={props.label} options={props.options} value={props.value} size={props.size}
      disabled={props.disabled} placeholder={props.placeholder}
      onChange={value => onEvent({ type: 'multiSelect', nodeId: id, eventId: props.onChange, value })} />
  ),
  Combobox: (node, context) => (
    <Combobox {...choiceControlProps(node, context)} placeholder={node.props.placeholder} />
  ),
  Tabs: (node, context) => (
    <Tabs {...choiceControlProps(node, context)} variant={node.props.variant}>{renderChildren(node.children, context)}</Tabs>
  ),
  Button: ({ id, props }, { onEvent }) => (
    <Button
      label={props.label}
      disabled={props.disabled}
      size={props.size}
      variant={props.variant}
      icon={props.icon}
      fullWidth={props.fullWidth}
      onClick={() => onEvent({ type: 'click', nodeId: id, eventId: props.onClick })}
    />
  ),
  Input: (node, context) => <Input {...textControlProps(node, context)} />,
  Textarea: (node, context) => <Textarea {...textControlProps(node, context)} rows={node.props.rows} monospace={node.props.monospace} />,
  Checkbox: (node, context) => <Checkbox {...booleanControlProps(node, context)}
    description={node.props.description} strikeThrough={node.props.strikeThrough} />,
  Switch: (node, context) => <Switch {...booleanControlProps(node, context)} />,
  Select: (node, context) => <Select {...choiceControlProps(node, context)} />,
  RadioGroup: (node, context) => <RadioGroup {...choiceControlProps(node, context)} orientation={node.props.orientation} />,
  SegmentedControl: (node, context) => (
    <SegmentedControl {...choiceControlProps(node, context)} fullWidth={node.props.fullWidth} />
  ),
};

function renderNode<Type extends NodeType>(
  node: NodeOfType<Type> & { type: Type },
  context: RenderContext,
) {
  return rendererRegistry[node.type](node, context);
}

type NodeProps = { node: UINode; onEvent: EventHandler };

function DisplayNode({ node, onEvent }: NodeProps) {
  return renderNode(node, { onEvent });
}

const RenderNode = memo(function RenderNode({ node, onEvent }: NodeProps) {
  if (node.type === 'Value') return <ValueNode node={node} />;
  const { container, control } = componentMetadata[node.type];
  if (container || control || node.type === 'Link' || node.type === 'CopyButton') return renderNode(node, { onEvent });
  return (
    <DisplayBoundary node={node}>
      <DisplayNode node={node} onEvent={onEvent} />
    </DisplayBoundary>
  );
});

function collectNumericValues(node: UINode, values: Map<string, number>) {
  if (node.type === 'Slider' || node.type === 'Stepper' || node.type === 'NumberInput') values.set(node.id, node.props.value);
  node.children?.forEach((child) => collectNumericValues(child, values));
}

export function TreeRenderer({ tree, onEvent }: { tree: UINode; onEvent: EventHandler }) {
  const numericValues = useMemo(() => {
    const values = new Map<string, number>();
    collectNumericValues(tree, values);
    return values;
  }, [tree]);

  return (
    <BusinessCopyScope>
      <NumericValues.Provider value={numericValues}>
        <RenderNode key={tree.id} node={tree} onEvent={onEvent} />
      </NumericValues.Provider>
    </BusinessCopyScope>
  );
}
