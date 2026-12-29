import { choiceOptions, effectiveSliderStep, validateTree, type Diagnostic, type ProgramSnapshot, type UIEvent, type UINode } from '@iui/protocol';
import { readStateSnapshot } from './output-values';

type EventFailure = { ok: false; diagnostic: Diagnostic };
export type EventInput = { ok: true; event: UIEvent } | EventFailure;
type EventWrite = { ok: true; binding: ProgramSnapshot['bindings'][number] } | EventFailure;

function invalid(path: string, message: string, nodeId?: string): EventFailure {
  return { ok: false, diagnostic: nodeId === undefined ? { path, message } : { path, message, nodeId } };
}

function readFields(input: unknown): Record<string, unknown> | undefined {
  if (typeof input !== 'object' || input === null) return;
  try {
    const prototype: unknown = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return;
    const descriptors = Object.getOwnPropertyDescriptors(input);
    const fields: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (typeof key !== 'string') return;
      const field = descriptors[key];
      if (!field.enumerable || !Object.hasOwn(field, 'value')) return;
      fields[key] = field.value;
    }
    return fields;
  } catch {
    return;
  }
}

export function readControlEvent(input: unknown): EventInput {
  const fields = readFields(input);
  if (fields === undefined) return invalid('$.event', '事件必须是普通数据对象');
  const { nodeId, eventId, type, value } = fields;
  if (typeof nodeId !== 'string' || nodeId.trim() === '') return invalid('$.event.nodeId', '事件缺少节点标识');
  if (typeof eventId !== 'string' || eventId.trim() === '') return invalid('$.event.eventId', '事件缺少事件标识', nodeId);
  if (type !== 'change' && type !== 'input' && type !== 'check' && type !== 'select' && type !== 'click' &&
      type !== 'range' && type !== 'multiSelect') {
    return invalid('$.event.type', '事件类型不受支持', nodeId);
  }
  if (Object.keys(fields).some((key) => key !== 'nodeId' && key !== 'eventId' && key !== 'type' && key !== 'value')) {
    return invalid('$.event', '事件包含未声明的字段', nodeId);
  }

  const identity = { nodeId, eventId };
  switch (type) {
    case 'click':
      if (!Object.hasOwn(fields, 'value')) return { ok: true, event: { ...identity, type } };
      return invalid('$.event.value', '点击事件不能携带值', nodeId);
    case 'change':
      if (typeof value === 'number' && Number.isFinite(value)) return { ok: true, event: { ...identity, type, value } };
      return invalid('$.event.value', '数值事件必须携带有限数值', nodeId);
    case 'check':
      if (typeof value === 'boolean') return { ok: true, event: { ...identity, type, value } };
      return invalid('$.event.value', '勾选事件必须携带布尔值', nodeId);
    case 'input':
    case 'select':
      if (typeof value === 'string') return { ok: true, event: { ...identity, type, value } };
      return invalid('$.event.value', '此类事件必须携带字符串', nodeId);
    case 'range': {
      const range = readStateSnapshot({ value })?.values.value;
      if (Array.isArray(range) && range.length === 2 && range.every(item => typeof item === 'number') && range[0] <= range[1]) {
        Object.freeze(range);
        return { ok: true, event: { ...identity, type, value: range } };
      }
      return invalid('$.event.value', '区间事件需要两个有序有限数值', nodeId);
    }
    case 'multiSelect': {
      const selected = readStateSnapshot({ value })?.values.value;
      if (Array.isArray(selected) && selected.every(item => typeof item === 'string') && new Set(selected).size === selected.length) {
        Object.freeze(selected);
        return { ok: true, event: { ...identity, type, value: selected } };
      }
      return invalid('$.event.value', '多选事件需要无重复且未超限的字符串数组', nodeId);
    }
  }
}

function activeChildren(node: UINode): readonly UINode[] {
  if (node.type !== 'Tabs') return node.children ?? [];
  const index = choiceOptions(node.props.options).findIndex(option => option.value === node.props.value);
  const selected = node.children[index];
  return selected === undefined ? [] : [selected];
}

export function* activeNodes(node: UINode): Iterable<UINode> {
  yield node;
  for (const child of activeChildren(node)) yield* activeNodes(child);
}

export function findActiveNode(node: UINode, id: string): UINode | undefined {
  if (node.id === id) return node;
  for (const child of activeChildren(node)) {
    const match = findActiveNode(child, id);
    if (match !== undefined) return match;
  }
}

function numericViolation(node: Extract<UINode, { type: 'Slider' | 'Stepper' | 'NumberInput' | 'RangeSlider' }>, value: number | number[]): string | undefined {
  const props = { ...node.props, value };
  const step = node.type === 'Slider' || node.type === 'RangeSlider'
    ? effectiveSliderStep(node.props.min, node.props.max, node.props.value, node.props.step) : undefined;
  const effectiveProps = step === undefined ? props : { ...props, step };
  const candidate = validateTree({ id: node.id, type: node.type, props: effectiveProps });
  return candidate.ok ? undefined : candidate.error.message;
}

type ValueEvent = Exclude<UIEvent, { type: 'click' }>;

function textSamples(value: string): string[] {
  if (value === '') return ['a', '1', '字'];
  // 改动最靠后的字母或数字，保留大小写、长度和其余分隔符。
  const last = /[A-Za-z0-9][^A-Za-z0-9]*$/.exec(value);
  if (last) {
    const char = last[0][0];
    const digits = '0123456789';
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const alphabet = digits.includes(char) ? digits : char === char.toLowerCase() ? letters : letters.toUpperCase();
    const index = alphabet.indexOf(char);
    const head = value.slice(0, last.index);
    const tail = value.slice(last.index + 1);
    return [1, -1].map(offset => head + alphabet[(index + offset + alphabet.length) % alphabet.length] + tail);
  }
  const [first, second] = value;
  const samples = [value + first];
  if (second !== undefined) {
    samples.unshift(second + first + value.slice(first.length + second.length));
    samples.push(value.slice(first.length));
  }
  return samples.filter(sample => sample !== value);
}

/** 每个控件最多提供三个不同的合法试探值，优先保持当前值的形态。 */
export function* differentControlEvents(node: UINode): Iterable<ValueEvent> {
  const seen = new Set<string | number | boolean>();
  for (const event of controlSamples(node)) {
    const key = Array.isArray(event.value) ? JSON.stringify(event.value) : event.value;
    if (seen.has(key)) continue;
    seen.add(key);
    yield event;
    if (seen.size === 3) return;
  }
}

function* controlSamples(node: UINode): Iterable<ValueEvent> {
  const { type, props } = node;
  if (!('onChange' in props) || props.disabled) return;
  const identity = { nodeId: node.id, eventId: props.onChange };
  switch (type) {
    case 'Input':
    case 'Textarea':
      for (const value of textSamples(props.value)) yield { ...identity, type: 'input', value };
      return;
    case 'DatePicker': {
      const { value, min = '0001-01-01', max = '9999-12-31' } = props;
      for (const direction of [1, -1]) {
        if (direction > 0 ? value >= max : value <= min) continue;
        const date = new Date(Date.parse(`${value}T00:00:00Z`) + direction * 86_400_000);
        yield { ...identity, type: 'input', value: date.toISOString().slice(0, 10) };
      }
      return;
    }
    case 'Checkbox':
    case 'Switch':
      yield { ...identity, type: 'check', value: !props.checked };
      return;
    case 'Slider':
    case 'Stepper':
    case 'NumberInput': {
      const { min, max, value } = props;
      const step = type === 'Stepper' ? 1 : type === 'Slider' ? effectiveSliderStep(min, max, value, props.step) : props.step;
      const edges = value === max ? [min, max] : [max, min];
      const adjacent = edges.map(edge => step === undefined ? value / 2 + edge / 2 : value + (edge > value ? step : -step));
      for (const next of [...adjacent, ...edges]) {
        if (next !== value && numericViolation(node, next) === undefined) yield { ...identity, type: 'change', value: next };
      }
      return;
    }
    case 'RangeSlider': {
      const { min, max, value: [lower, upper] } = props;
      for (const value of [[min, upper], [lower, max], [upper, upper], [lower, lower]]) {
        if (value[0] !== lower || value[1] !== upper) yield { ...identity, type: 'range', value };
      }
      return;
    }
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox':
    case 'Tabs': {
      for (const { value } of choiceOptions(props.options)) {
        if (value !== props.value) yield { ...identity, type: 'select', value };
      }
      return;
    }
    case 'MultiSelect': {
      if (props.value.length) yield { ...identity, type: 'multiSelect', value: props.value.slice(1) };
      if (props.value.length > 1) yield { ...identity, type: 'multiSelect', value: props.value.slice(0, -1) };
      const selected = new Set(props.value);
      for (const { value } of choiceOptions(props.options)) {
        if (!selected.has(value)) yield { ...identity, type: 'multiSelect', value: [...props.value, value] };
      }
      return;
    }
  }
}

export function resolveControlEvent(program: ProgramSnapshot, tree: UINode, event: UIEvent,
  dynamic?: ProgramSnapshot['bindings'][number]): EventWrite {
  const { nodeId, eventId, type } = event;
  const node = findActiveNode(tree, nodeId);
  if (node === undefined) return invalid('$.event.nodeId', '节点不在当前结果树中', nodeId);
  const binding = dynamic
    ? (dynamic.nodeId === nodeId && dynamic.eventId === eventId ? dynamic : undefined)
    : program.bindings.find((item) => item.nodeId === nodeId && item.eventId === eventId);
  if (binding === undefined) return invalid('$.event.eventId', '事件与当前节点的绑定不匹配', nodeId);
  if ('disabled' in node.props && node.props.disabled) return invalid('$.event.nodeId', '控件已禁用', nodeId);
  const accepted = { ok: true, binding } as const;

  switch (node.type) {
    case 'Slider':
    case 'Stepper':
    case 'NumberInput': {
      if (type !== 'change') break;
      const violation = numericViolation(node, event.value);
      if (violation !== undefined) return invalid('$.event.value', violation, nodeId);
      return accepted;
    }
    case 'RangeSlider': {
      if (type !== 'range') break;
      const violation = numericViolation(node, event.value);
      return violation === undefined ? accepted : invalid('$.event.value', violation, nodeId);
    }
    case 'DatePicker': {
      if (type !== 'input') break;
      const result = validateTree({ ...node, props: { ...node.props, value: event.value } });
      return result.ok ? accepted : invalid('$.event.value', result.error.message, nodeId);
    }
    case 'Input':
    case 'Textarea':
      if (type === 'input') return accepted;
      break;
    case 'Switch':
    case 'Checkbox':
      if (type === 'check') return accepted;
      break;
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox':
    case 'Tabs':
      if (type !== 'select') break;
      if (!choiceOptions(node.props.options).some(option => option.value === event.value)) {
        return invalid('$.event.value', '值不在当前控件的选项中', nodeId);
      }
      return accepted;
    case 'MultiSelect': {
      if (type !== 'multiSelect') break;
      const options = new Set(choiceOptions(node.props.options).map(option => option.value));
      if (!event.value.every(value => options.has(value))) return invalid('$.event.value', '值不在当前控件的选项中', nodeId);
      return accepted;
    }
    case 'Button':
      if (type === 'click' && (binding.action !== undefined || binding.value !== undefined)) return accepted;
      break;
  }
  return invalid('$.event.type', '事件类型与当前控件不匹配', nodeId);
}
