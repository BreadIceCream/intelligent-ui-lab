import {
  Avatar, Badge, BarChart, Box, Button, Card, Checkbox, CodeBlock, Disclosure, Divider, Grid, Heading, Icon,
  Image, Input, LineChart, List, Markdown, Progress, RadioGroup, Row, SegmentedControl, Select, Slider,
  Stepper, Switch, Table, Text, Textarea, Value,
} from '@iui/components';
import type { UIEvent, UINode } from '@iui/protocol';
import { Fragment, type ReactElement } from 'react';

type EventHandler = (event: UIEvent) => void;
type NodeType = UINode['type'];
type NodeOfType<Type extends NodeType> = Extract<UINode, { type: Type }>;
type RenderContext = { onEvent: EventHandler; numericValues: ReadonlyMap<string, number> };
type RendererRegistry = {
  [Type in NodeType]: (node: NodeOfType<Type>, context: RenderContext) => ReactElement;
};

function renderChildren(children: UINode[], context: RenderContext) {
  return children.map((child) => renderNode(child, context));
}

function renderPanel(View: typeof Box) {
  return ({ props, children }: NodeOfType<'Box' | 'Card'>, context: RenderContext) => (
    <View
      padding={props.padding}
      gap={props.gap}
      align={props.align}
      radius={props.radius}
      surface={props.surface}
      border={props.border}
    >
      {renderChildren(children, context)}
    </View>
  );
}

function numericControlProps({ id, props }: NodeOfType<'Slider' | 'Stepper'>, { onEvent }: RenderContext) {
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

function renderBooleanControl(View: typeof Checkbox) {
  return ({ id, props }: NodeOfType<'Checkbox' | 'Switch'>, { onEvent }: RenderContext) => (
    <View
      label={props.label}
      checked={props.checked}
      disabled={props.disabled}
      size={props.size}
      onChange={(value) => onEvent({ type: 'check', nodeId: id, eventId: props.onChange, value })}
    />
  );
}

function choiceControlProps(
  { id, props }: NodeOfType<'Select' | 'RadioGroup' | 'SegmentedControl'>,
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

export const rendererRegistry: RendererRegistry = {
  Box: renderPanel(Box),
  Card: renderPanel(Card),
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
  Progress: ({ props }) => <Progress label={props.label} value={props.value} size={props.size} tone={props.tone} />,
  Image: ({ props }) => (
    <Image
      asset={props.asset}
      alt={props.alt}
      aspectRatio={props.aspectRatio}
      fit={props.fit}
      radius={props.radius}
      width={props.width}
    />
  ),
  Icon: ({ props }) => <Icon name={props.name} label={props.label} size={props.size} color={props.color} />,
  Avatar: ({ props }) => <Avatar name={props.name} size={props.size} shape={props.shape} />,
  Badge: ({ props }) => <Badge content={props.content} tone={props.tone} size={props.size} variant={props.variant} />,
  CodeBlock: ({ props }) => (
    <CodeBlock code={props.code} language={props.language} wrap={props.wrap} size={props.size} />
  ),
  Table: ({ props }) => (
    <Table
      caption={props.caption}
      columns={props.columns}
      rows={props.rows}
      density={props.density}
      striped={props.striped}
      align={props.align}
    />
  ),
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
  LineChart: ({ props }) => (
    <LineChart
      label={props.label}
      labels={props.labels}
      values={props.values}
      unit={props.unit}
      tone={props.tone}
      showGrid={props.showGrid}
    />
  ),
  Value: ({ props }, { numericValues }) => {
    const value = props.source === undefined ? props.value : numericValues.get(props.source);
    if (value === undefined) throw new Error('Value 缺少已校验的数值来源');

    return (
      <Value
        value={value * props.scale + props.offset}
        unit={props.unit}
        precision={props.precision}
        size={props.size}
        weight={props.weight}
      />
    );
  },
  Slider: (node, context) => (
    <Slider {...numericControlProps(node, context)} tone={node.props.tone} step={node.props.step} />
  ),
  Stepper: (node, context) => <Stepper {...numericControlProps(node, context)} />,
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
  Textarea: (node, context) => <Textarea {...textControlProps(node, context)} rows={node.props.rows} />,
  Checkbox: renderBooleanControl(Checkbox),
  Switch: renderBooleanControl(Switch),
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
  return <Fragment key={node.id}>{rendererRegistry[node.type](node, context)}</Fragment>;
}

function collectNumericValues(node: UINode, values: Map<string, number>) {
  if (node.type === 'Slider' || node.type === 'Stepper') values.set(node.id, node.props.value);
  node.children?.forEach((child) => collectNumericValues(child, values));
}

export function TreeRenderer({ tree, onEvent }: { tree: UINode; onEvent: EventHandler }) {
  const numericValues = new Map<string, number>();
  collectNumericValues(tree, numericValues);
  return renderNode(tree, { onEvent, numericValues });
}
