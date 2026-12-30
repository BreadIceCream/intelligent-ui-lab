import {
  Avatar, Badge, BarChart, Box, BusinessCopyScope, Button, Card, Checkbox, CodeBlock, Disclosure, Divider, Grid, Heading, Icon,
  Image, Input, LineChart, List, Markdown, Progress, RadioGroup, Row, SegmentedControl, Select, Slider,
  Stepper, Switch, Table, Text, Textarea, Value,
  Carousel, CopyButton, DatePicker, Diagram, DonutChart, Formula, GeoMap, Link, Show,
  Alert, AreaChart, AspectRatio, Combobox, Dialog, MultiSelect, NumberInput, Popover, RangeSlider,
  ScatterChart, ScrollArea, Skeleton, Spacer, Spinner, Stack, Tabs, Tooltip,
} from '@iui/components';
import { componentMetadata, componentTypes, type UIEvent, type UINode } from '@iui/protocol';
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

// 注册器也可单独调用。只读取 Shared 对该类型声明的自有数据属性，不遍历调用者给出的额外键。
const declaredKeys = Object.fromEntries(componentTypes.map(type => [
  type, Object.keys(componentMetadata[type].fields),
])) as Record<NodeType, string[]>;

function projectProps<P extends UINode['props']>(type: NodeType, props: P): P {
  const projected: Record<string, unknown> = {};
  for (const key of declaredKeys[type]) {
    const entry = Object.getOwnPropertyDescriptor(props, key);
    if (entry?.enumerable && Object.hasOwn(entry, 'value')) projected[key] = entry.value;
  }
  return projected as P;
}

type ValueProps = NodeOfType<'Value'>['props'];

function renderValue({ props, value }: { props: ValueProps; value: number | undefined }) {
  if (value === undefined) throw new Error('Value 缺少已校验的数值来源');

  return <Value {...props} value={value * props.scale + props.offset} />;
}

const NumericReadout = memo(renderValue);

function ValueNode({ node }: { node: NodeOfType<'Value'> }) {
  // 数值来源可能位于另一棵未改变的子树中。
  const { props } = node;
  const displayProps = useMemo(() => projectProps('Value', props), [props]);
  const value = props.source === undefined ? props.value : use(NumericValues).get(props.source);
  return (
    <DisplayBoundary node={node} sourceValue={value}>
      <NumericReadout props={displayProps} value={value} />
    </DisplayBoundary>
  );
}

// 属性已在树入口校验。这里只注册受信组件，各组件单独构造宿主属性。
// 状态事件需要把函数和事件标识适配，其他外观字段无须二次枚举。
const views: RendererRegistry = {
  Box: ({ props, children }, context) =>
    <Box {...props}>{renderChildren(children, context)}</Box>,
  Row: ({ props, children }, context) =>
    <Row {...props}>{renderChildren(children, context)}</Row>,
  Grid: ({ props, children }, context) =>
    <Grid {...props}>{renderChildren(children, context)}</Grid>,
  Card: ({ props, children }, context) =>
    <Card {...props}>{renderChildren(children, context)}</Card>,
  List: ({ props, children }, context) =>
    <List {...props}>{renderChildren(children, context)}</List>,
  Disclosure: ({ props, children }, context) =>
    <Disclosure {...props}>{renderChildren(children, context)}</Disclosure>,
  Show: ({ props, children }, context) =>
    <Show {...props}>{renderChildren(children, context)}</Show>,
  Carousel: ({ props, children }, context) =>
    <Carousel {...props}>{renderChildren(children, context)}</Carousel>,
  Stack: ({ props, children }, context) =>
    <Stack {...props}>{renderChildren(children, context)}</Stack>,
  ScrollArea: ({ props, children }, context) =>
    <ScrollArea {...props}>{renderChildren(children, context)}</ScrollArea>,
  AspectRatio: ({ props, children }, context) =>
    <AspectRatio {...props}>{renderChildren(children, context)}</AspectRatio>,
  Popover: ({ props, children }, context) =>
    <Popover {...props}>{renderChildren(children, context)}</Popover>,
  Dialog: ({ props, children }, context) =>
    <Dialog {...props}>{renderChildren(children, context)}</Dialog>,

  Spacer: ({ props }) => <Spacer {...props} />,
  Text: ({ props }) => <Text {...props} />,
  Markdown: ({ props }) => <Markdown {...props} />,
  CopyButton: ({ props }) => <CopyButton {...props} />,
  Link: ({ props }) => <Link {...props} />,
  Heading: ({ props }) => <Heading {...props} />,
  Divider: ({ props }) => <Divider {...props} />,
  Progress: ({ props }) => <Progress {...props} />,
  Image: ({ props }) => <Image {...props} />,
  Icon: ({ props }) => <Icon {...props} />,
  Avatar: ({ props }) => <Avatar {...props} />,
  Badge: ({ props }) => <Badge {...props} />,
  CodeBlock: ({ props }) => <CodeBlock {...props} />,
  Formula: ({ props }) => <Formula {...props} />,
  Tooltip: ({ props }) => <Tooltip {...props} />,
  Spinner: ({ props }) => <Spinner {...props} />,
  Skeleton: ({ props }) => <Skeleton {...props} />,
  Alert: ({ props }) => <Alert {...props} />,
  Table: ({ props }) => <Table {...props} />,
  BarChart: ({ props }) => <BarChart {...props} />,
  AreaChart: ({ props }) => <AreaChart {...props} />,
  LineChart: ({ props }) => <LineChart {...props} />,
  ScatterChart: ({ props }) => <ScatterChart {...props} />,
  DonutChart: ({ props }) => <DonutChart {...props} />,
  Diagram: ({ props }) => <Diagram {...props} />,
  GeoMap: ({ props }) => <GeoMap {...props} />,
  Value: ({ props }, { numericValues }) => renderValue({
    props,
    value: props.source === undefined ? props.value : numericValues?.get(props.source),
  }),

  Button: ({ id, props }, { onEvent }) =>
    <Button {...props} onClick={() => onEvent({ type: 'click', nodeId: id, eventId: props.onClick })} />,
  Slider: ({ id, props }, { onEvent }) =>
    <Slider {...props} onChange={value => onEvent({ type: 'change', nodeId: id, eventId: props.onChange, value })} />,
  Stepper: ({ id, props }, { onEvent }) =>
    <Stepper {...props} onChange={value => onEvent({ type: 'change', nodeId: id, eventId: props.onChange, value })} />,
  NumberInput: ({ id, props }, { onEvent }) =>
    <NumberInput {...props} onChange={value => onEvent({ type: 'change', nodeId: id, eventId: props.onChange, value })} />,
  RangeSlider: ({ id, props }, { onEvent }) =>
    <RangeSlider {...props} onChange={value => onEvent({ type: 'range', nodeId: id, eventId: props.onChange, value })} />,
  Input: ({ id, props }, { onEvent }) =>
    <Input {...props} onChange={value => onEvent({ type: 'input', nodeId: id, eventId: props.onChange, value })} />,
  Textarea: ({ id, props }, { onEvent }) =>
    <Textarea {...props} onChange={value => onEvent({ type: 'input', nodeId: id, eventId: props.onChange, value })} />,
  DatePicker: ({ id, props }, { onEvent }) =>
    <DatePicker {...props} onChange={value => onEvent({ type: 'input', nodeId: id, eventId: props.onChange, value })} />,
  Checkbox: ({ id, props }, { onEvent }) =>
    <Checkbox {...props} onChange={value => onEvent({ type: 'check', nodeId: id, eventId: props.onChange, value })} />,
  Switch: ({ id, props }, { onEvent }) =>
    <Switch {...props} onChange={value => onEvent({ type: 'check', nodeId: id, eventId: props.onChange, value })} />,
  Select: ({ id, props }, { onEvent }) =>
    <Select {...props} onChange={value => onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value })} />,
  RadioGroup: ({ id, props }, { onEvent }) =>
    <RadioGroup {...props} onChange={value => onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value })} />,
  SegmentedControl: ({ id, props }, { onEvent }) =>
    <SegmentedControl {...props} onChange={value => onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value })} />,
  Combobox: ({ id, props }, { onEvent }) =>
    <Combobox {...props} onChange={value => onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value })} />,
  MultiSelect: ({ id, props }, { onEvent }) =>
    <MultiSelect {...props} onChange={value => onEvent({ type: 'multiSelect', nodeId: id, eventId: props.onChange, value })} />,
  Tabs: ({ id, props, children }, context) => (
    <Tabs {...props} onChange={value => context.onEvent({ type: 'select', nodeId: id, eventId: props.onChange, value })}>
      {renderChildren(children, context)}
    </Tabs>
  ),
};

function register<Type extends NodeType>(type: Type) {
  const view = views[type];
  return (node: NodeOfType<Type>, context: RenderContext) =>
    view({ ...node, props: projectProps(type, node.props) }, context);
}

export const rendererRegistry = Object.fromEntries(
  componentTypes.map(type => [type, register(type)]),
) as RendererRegistry;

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
