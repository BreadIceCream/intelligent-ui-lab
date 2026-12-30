// @vitest-environment jsdom

import * as components from '@iui/components';
import { componentMetadata, componentTypes, type UIEvent, type UINode } from '@iui/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { customPrimitive, primitives } from '../../../fixtures/primitives';
import { prepareTree, TreeRenderer } from './index';
import { rendererRegistry } from './tree-renderer';

afterEach(cleanup);

type NodeType = UINode['type'];
type NodeOfType<Type extends NodeType> = Extract<UINode, { type: Type }>;

const overrides = {
  Show: { when: false },
  DatePicker: { size: 'lg' },
  Link: { variant: 'outline', size: 'lg' },
  CopyButton: { variant: 'ghost', size: 'sm' },
  Formula: { inline: true, size: 'sm' },
  DonutChart: { size: 'lg' },
  Diagram: { tone: 'accent' },
  GeoMap: { tone: 'accent' },
  Carousel: { columns: 2, gap: 'md' },
  Box: { padding: 'lg', gap: 'none', align: 'end', radius: 'sm', surface: 'subtle', border: false },
  Card: { padding: 'none', gap: 'lg', align: 'center', radius: 'lg', surface: 'default', border: true, title: '自定义标题' },
  Row: { padding: 'lg', gap: 'none', align: 'end', justify: 'between', wrap: false },
  Grid: { padding: 'none', gap: 'lg', columns: 4 },
  Text: { size: 'lg', weight: 'semibold', align: 'end' },
  Heading: { level: 3, align: 'center' },
  Markdown: { density: 'compact' },
  Divider: { variant: 'dashed', weight: 'thick' },
  List: { density: 'compact', marker: 'none' },
  Disclosure: { variant: 'card', size: 'lg' },
  Image: { radius: 'lg', width: 'third', loading: 'lazy' },
  Icon: { size: 'sm', color: 'secondary' },
  Avatar: { size: 'lg', shape: 'square' },
  Badge: { size: 'sm', variant: 'outline' },
  CodeBlock: { wrap: true, size: 'sm' },
  Table: { density: 'compact', striped: true, align: 'end', sortable: true },
  BarChart: { tone: 'accent', showGrid: false },
  LineChart: { tone: 'accent', showGrid: false },
  Value: { size: 'lg', weight: 'medium' },
  Progress: { size: 'lg', tone: 'accent' },
  Button: { size: 'lg', variant: 'ghost', icon: 'check', fullWidth: true },
  Slider: { size: 'lg', tone: 'accent', step: 2 },
  Stepper: { size: 'lg' },
  Checkbox: { size: 'lg' },
  Switch: { size: 'lg' },
  Input: { size: 'lg' },
  Select: { size: 'lg' },
  Textarea: { size: 'lg', rows: 6 },
  RadioGroup: { size: 'lg', orientation: 'horizontal' },
  SegmentedControl: { size: 'lg', fullWidth: true },
  Stack: { direction: 'row', align: 'center', justify: 'between', gap: 'lg', wrap: true, padding: 'md' },
  Spacer: { orientation: 'horizontal', grow: true, size: 'md' },
  ScrollArea: { height: 'lg' },
  AspectRatio: { ratio: '4:3' },
  NumberInput: { prefix: '¥', size: 'lg', unit: '元' },
  RangeSlider: { prefix: '¥', size: 'sm', showBounds: false, tone: 'accent' },
  Combobox: { placeholder: '查找一项', size: 'sm' },
  MultiSelect: { placeholder: '选择多项', size: 'lg' },
  Tabs: { variant: 'pill', size: 'lg' },
  Dialog: { description: '查看参数', size: 'lg' },
  Tooltip: { placement: 'right' },
  Popover: { placement: 'bottom', title: '更多信息' },
  Spinner: { size: 'lg', tone: 'accent' },
  Skeleton: { size: 'sm', lines: 4, animate: false },
  Alert: { title: '已完成', tone: 'success' },
  AreaChart: { tone: 'accent', showGrid: false },
  ScatterChart: { xLabel: '分钟', yLabel: '距离', tone: 'accent', showGrid: false },
} satisfies { [Type in NodeType]: Partial<NodeOfType<Type>['props']> };

function prepareValidTree(input: unknown): UINode {
  const result = prepareTree(input);
  if (!result.ok) throw new Error(`${result.error.path}: ${result.error.message}`);
  return result.tree;
}

function registryElement<Type extends NodeType>(node: NodeOfType<Type> & { type: Type }) {
  return rendererRegistry[node.type](node, { onEvent: vi.fn(), numericValues: new Map() });
}

describe('Component property mappings', () => {
  it('keeps the renderer, shared catalog and both sample variants in sync', () => {
    expect(Object.keys(rendererRegistry).sort()).toEqual(Object.keys(componentMetadata).sort());
    for (const type of componentTypes) {
      const definition = componentMetadata[type];
      const sample = primitives[type];
      for (const variant of [sample, customPrimitive(type)]) {
        const node = prepareValidTree(variant);
        expect(Boolean(node.children), type).toBe(definition.container);
        const events = Object.keys(node.props).filter(key => key === 'onChange' || key === 'onClick');
        expect(events, type).toEqual(definition.control ? [definition.control.event] : []);
        for (const key of Object.keys(node.props)) {
          expect(Object.hasOwn(definition.fields, key), `${type}.${key}`).toBe(true);
        }
        for (const [key, field] of Object.entries(definition.fields)) {
          const path = `${type}.${key}`;
          if (field.required) expect(Object.hasOwn(variant.props, key), path).toBe(true);
          if (field.defaultValue !== undefined && !Object.hasOwn(variant.props, key)) {
            expect(Reflect.get(node.props, key), path).toEqual(field.defaultValue);
          }
          if (field.values && Object.hasOwn(node.props, key)) {
            expect(field.values, path).toContain(Reflect.get(node.props, key));
          }
        }
      }
    }
  });

  it.each(componentTypes)('passes every %s override to its own view', (type) => {
    const sample = primitives[type];
    const raw = { ...sample, props: { ...sample.props, ...overrides[type] } };
    const view = registryElement(prepareValidTree(raw));

    expect(view.type).toBe(components[type]);
    expect(view.props).toMatchObject(overrides[type]);
    if ('onChange' in sample.props) expect(view.props).toMatchObject({ onChange: expect.any(Function) });
    if ('onClick' in sample.props) expect(view.props).toMatchObject({ onClick: expect.any(Function) });
  });

  it.each(componentTypes)('projects every declared option in the custom %s sample without reading extra getters', type => {
    const sample = customPrimitive(type);
    const node = prepareValidTree(sample);
    const read = vi.fn(() => 'untrusted');
    Object.defineProperty(node.props, 'onInput', { get: read, enumerable: true });
    const element = registryElement(node);
    expect(read).not.toHaveBeenCalled();
    expect(element.props).not.toHaveProperty('onInput');
    for (const key of Object.keys(sample.props)) {
      if (key === componentMetadata[type].control?.event) continue;
      expect(element.props, type).toHaveProperty(key, Reflect.get(node.props, key));
    }
  });

  it('projects only the declared control fields into the component', () => {
    const slider = prepareValidTree(primitives.Slider);
    if (slider.type !== 'Slider') throw new Error('预期样本根节点为 Slider');
    const props = { ...slider.props, style: { display: 'none' }, onInput: 'event_unlisted' };
    const view = registryElement({ ...slider, props });

    expect(view.props).toMatchObject({ label: slider.props.label, onChange: expect.any(Function) });
    expect(view.props).not.toHaveProperty('style');
    expect(view.props).not.toHaveProperty('onInput');
  });

  it.each(componentTypes)('does not forward undeclared DOM attributes from %s', type => {
    const node = prepareValidTree(primitives[type]);
    Object.assign(node.props, { style: { display: 'none' }, onInput: 'untrusted' });
    const view = registryElement(node);
    expect(view.props).not.toHaveProperty('style');
    expect(view.props).not.toHaveProperty('onInput');
  });

  it('keeps style, step, and event bindings across an update and rejects an unauthorized icon', () => {
    const sliderProps = {
      label: '用时', min: 0.5, max: 2.5, value: 1.5, step: 0.25,
      size: 'lg', tone: 'accent', onChange: 'event_duration',
    };
    const slider = { id: 'duration', type: 'Slider', props: sliderProps };
    const value = {
      id: 'cost', type: 'Value', props: { source: 'duration', scale: 4, unit: '元', size: 'lg', weight: 'semibold' },
    };
    const button = { id: 'save', type: 'Button', props: { label: '保存', variant: 'ghost', onClick: 'event_save' } };
    const raw = { id: 'planner', type: 'Box', props: { padding: 'lg' }, children: [slider, value, button] };
    const onEvent = vi.fn<(event: UIEvent) => void>();
    const { container, rerender } = render(<TreeRenderer tree={prepareValidTree(raw)} onEvent={onEvent} />);
    const applyCandidate = (candidate: unknown) => {
      const result = prepareTree(candidate);
      if (result.ok) rerender(<TreeRenderer tree={result.tree} onEvent={onEvent} />);
      return result;
    };
    const input = screen.getByRole<HTMLInputElement>('slider', { name: '用时' });
    const save = screen.getByRole('button', { name: '保存' });
    const readout = container.querySelector('.iui-value');
    expect(input.step).toBe('0.25');
    expect(input.valueAsNumber).toBe(1.5);
    expect(readout?.textContent).toBe('6 元');

    fireEvent.change(input, { target: { value: '1.75' } });
    const next = { ...raw, children: [{ ...slider, props: { ...sliderProps, value: 1.75 } }, value, button] };
    expect(applyCandidate(next).ok).toBe(true);
    expect(input.valueAsNumber).toBe(1.75);
    expect(input.step).toBe('0.25');
    expect(input.closest('.iui-slider')?.getAttribute('data-size')).toBe('lg');
    expect(input.closest('.iui-slider')?.getAttribute('data-tone')).toBe('accent');
    expect(readout?.textContent).toBe('7 元');
    expect(readout?.getAttribute('data-size')).toBe('lg');
    expect(readout?.getAttribute('data-weight')).toBe('semibold');
    expect(save.getAttribute('data-variant')).toBe('ghost');

    const rejected = applyCandidate({
      ...next,
      children: [slider, value, { ...button, props: { ...button.props, icon: 'https://example.invalid/icon.svg' } }],
    });
    expect(rejected).toMatchObject({ ok: false, error: { nodeId: 'save', path: '$.children[2].props.icon' } });
    expect(input.valueAsNumber).toBe(1.75);
    expect(readout?.textContent).toBe('7 元');
    fireEvent.click(save);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'change', nodeId: 'duration', eventId: 'event_duration', value: 1.75 }],
      [{ type: 'click', nodeId: 'save', eventId: 'event_save' }],
    ]);

    const lockedSlider = { ...slider, props: { ...sliderProps, value: 1.75, disabled: true } };
    expect(applyCandidate({ ...next, children: [lockedSlider, value, button] }).ok).toBe(true);
    expect(input.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '2' } });
    expect(onEvent).toHaveBeenCalledTimes(2);
  });
});
