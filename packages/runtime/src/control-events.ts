import { validateTree, type Diagnostic, type ProgramSnapshot, type UIEvent, type UINode } from '@iui/protocol';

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
  if (type !== 'change' && type !== 'input' && type !== 'check' && type !== 'select' && type !== 'click') {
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
  }
}

function findNode(node: UINode, id: string): UINode | undefined {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const match = findNode(child, id);
    if (match !== undefined) return match;
  }
}

function numericViolation(node: Extract<UINode, { type: 'Slider' | 'Stepper' }>, value: number): string | undefined {
  const props = { ...node.props, value };
  // 缺省步长与原生滑块组件一致，整数组合按 1 移动，其余组合允许任意步长。
  const effectiveProps = node.type === 'Slider' && node.props.step === undefined &&
    [node.props.min, node.props.max, node.props.value].every(Number.isInteger)
    ? { ...props, step: 1 }
    : props;
  const candidate = validateTree({ id: node.id, type: node.type, props: effectiveProps });
  return candidate.ok ? undefined : candidate.error.message;
}

export function resolveControlEvent(program: ProgramSnapshot, tree: UINode, event: UIEvent,
  dynamic?: ProgramSnapshot['bindings'][number]): EventWrite {
  const { nodeId, eventId, type } = event;
  const node = findNode(tree, nodeId);
  if (node === undefined) return invalid('$.event.nodeId', '节点不在当前结果树中', nodeId);
  const binding = dynamic
    ? (dynamic.nodeId === nodeId && dynamic.eventId === eventId ? dynamic : undefined)
    : program.bindings.find((item) => item.nodeId === nodeId && item.eventId === eventId);
  if (binding === undefined) return invalid('$.event.eventId', '事件与当前节点的绑定不匹配', nodeId);
  if ('disabled' in node.props && node.props.disabled) return invalid('$.event.nodeId', '控件已禁用', nodeId);
  const accepted = { ok: true, binding } as const;

  switch (node.type) {
    case 'Slider':
    case 'Stepper': {
      if (type !== 'change') break;
      const violation = numericViolation(node, event.value);
      if (violation !== undefined) return invalid('$.event.value', violation, nodeId);
      return accepted;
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
      if (type !== 'select') break;
      if (!node.props.options.includes(event.value)) return invalid('$.event.value', '值不在当前控件的选项中', nodeId);
      return accepted;
    case 'Button':
      if (type === 'click' && (binding.action !== undefined || binding.value !== undefined)) return accepted;
      break;
  }
  return invalid('$.event.type', '事件类型与当前控件不匹配', nodeId);
}
