import type { UINode } from './types';

type ScalarKinds = { string: string; number: number; boolean: boolean };
type Kind = keyof ScalarKinds;
type PropsFor<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type TargetFields = {
  [Type in UINode['type']]: { [Key in keyof PropsFor<Type>]?: {
    [K in Kind]: NonNullable<PropsFor<Type>[Key]> extends ScalarKinds[K] ? K : never;
  }[Kind] };
};

const layout = { padding: 'string', gap: 'string' } as const;
const panel = { ...layout, align: 'string', radius: 'string', surface: 'string', border: 'boolean' } as const;
const sized = { size: 'string' } as const;
const typography = { ...sized, weight: 'string' } as const;
const disabled = { disabled: 'boolean' } as const;
const textInput = { ...sized, ...disabled, value: 'string' } as const;
const checkInput = { ...sized, ...disabled, checked: 'boolean' } as const;
const numberInput = { ...sized, ...disabled, value: 'number' } as const;
const chart = { tone: 'string', showGrid: 'boolean', unit: 'string' } as const;

const targets: Record<UINode['type'], Readonly<Record<string, Kind>>> = {
  Box: panel,
  Card: panel,
  Row: { ...layout, align: 'string', justify: 'string', wrap: 'boolean' },
  Grid: { ...layout, columns: 'number' },
  List: { ordered: 'boolean', density: 'string', marker: 'string' },
  Disclosure: { ...sized, variant: 'string' },
  Text: { ...typography, content: 'string', color: 'string', align: 'string' },
  Markdown: { content: 'string', density: 'string' },
  Heading: { content: 'string', align: 'string', level: 'number' },
  Divider: { variant: 'string', weight: 'string' },
  Progress: { ...sized, value: 'number', tone: 'string' },
  Slider: { ...numberInput, tone: 'string' },
  Stepper: numberInput,
  Button: { ...sized, ...disabled, variant: 'string', fullWidth: 'boolean' },
  Input: textInput,
  Textarea: { ...textInput, rows: 'number' },
  Checkbox: checkInput,
  Switch: checkInput,
  Select: textInput,
  RadioGroup: { ...textInput, orientation: 'string' },
  SegmentedControl: { ...textInput, fullWidth: 'boolean' },
  Image: { radius: 'string', width: 'string', aspectRatio: 'string', fit: 'string' },
  Icon: { ...sized, color: 'string' },
  Avatar: { ...sized, shape: 'string' },
  Badge: { ...sized, content: 'string', tone: 'string', variant: 'string' },
  CodeBlock: { ...sized, wrap: 'boolean' },
  Table: { density: 'string', striped: 'boolean', align: 'string' },
  BarChart: chart,
  LineChart: chart,
  Value: { ...typography, value: 'number', unit: 'string', precision: 'number' },
} satisfies TargetFields;

export function targetKind(node: UINode, prop: string): Kind | undefined {
  if (node.type === 'Value' && node.props.source !== undefined && prop === 'value') {
    return undefined;
  }
  const fields = targets[node.type];
  return Object.hasOwn(fields, prop) ? fields[prop] : undefined;
}

type ControlTarget = { eventId: string; prop: 'value' | 'checked'; kind: Kind } | { eventId: string; prop?: never };

export function controlTarget(node: UINode): ControlTarget | undefined {
  switch (node.type) {
    case 'Slider':
    case 'Stepper':
      return { eventId: node.props.onChange, prop: 'value', kind: 'number' };
    case 'Input':
    case 'Textarea':
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
      return { eventId: node.props.onChange, prop: 'value', kind: 'string' };
    case 'Checkbox':
    case 'Switch':
      return { eventId: node.props.onChange, prop: 'checked', kind: 'boolean' };
    case 'Button':
      return { eventId: node.props.onClick };
  }
}
