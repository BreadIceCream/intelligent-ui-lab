import { parseSource, SourceError, type SourceItem } from '@iui/parser';
import { componentTypes, validateProgram, type Diagnostic, type ProgramSnapshot, type Scalar } from '@iui/protocol';
import { CompileError } from './diagnostic';
import { compileExpression } from './expression';

const maxSourceBytes = 64 * 1024;
const maxTemplateDepth = 64;
const encoder = new TextEncoder();
const components: ReadonlySet<string> = new Set(componentTypes);
const containers = new Set(['Box', 'Row', 'Grid', 'Card', 'List', 'Disclosure']);
const reservedNames = new Set(['__proto__', 'constructor', 'prototype']);
const changeProps = new Map<string, string>([
  ['Slider', 'value'], ['Stepper', 'value'], ['Input', 'value'], ['Textarea', 'value'],
  ['Select', 'value'], ['RadioGroup', 'value'], ['SegmentedControl', 'value'],
  ['Checkbox', 'checked'], ['Switch', 'checked'],
]);

type DraftNode = { id: string; type: string; props: Record<string, unknown>; children?: DraftNode[] };
type Container = { type: string; line: number; children: DraftNode[] };
type OpenTag = Extract<SourceItem, { kind: 'open' }>;
type DraftProgram = Pick<ProgramSnapshot, 'targets' | 'bindings'> & {
  states: Map<string, Scalar>;
  derived: Map<string, ReturnType<typeof compileExpression>>;
};

export function checkSourceSize(source: string): void {
  if (source.length <= maxSourceBytes && encoder.encode(source).byteLength <= maxSourceBytes) return;

  let bytes = 0;
  let line = 1;
  for (const character of source) {
    const codePoint = character.codePointAt(0)!;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (bytes > maxSourceBytes) {
      throw new CompileError('input', line, '原文超过 64 KiB 的 UTF-8 大小上限');
    }
    if (character === '\n') line++;
  }
}

export function parse(source: string, final: boolean): SourceItem[] {
  try {
    return parseSource(source, final);
  } catch (error) {
    if (error instanceof SourceError) throw new CompileError('parse', error.line, error.message);
    throw error;
  }
}

function fail(line: number, message: string): never {
  throw new CompileError('compile', line, message);
}

function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function tagProps(item: OpenTag, nodeId: string, draft: DraftProgram): Record<string, unknown> {
  const { name, line, refs } = item;
  const props: Record<string, unknown> = Object.assign(Object.create(null), item.props);
  if (Object.hasOwn(props, 'onChange') || Object.hasOwn(props, 'onClick')) {
    fail(line, '事件处理必须引用一个状态');
  }

  const changeProp = changeProps.get(name);
  if (changeProp !== undefined) {
    const state = refs.onChange;
    if (state === undefined || refs[changeProp] !== state || !draft.states.has(state)) {
      fail(line, `${name} 的 ${changeProp} 和 onChange 必须引用同一个已声明状态`);
    }
    const eventId = `e${draft.bindings.length + 1}`;
    props.onChange = eventId;
    draft.bindings.push({ nodeId, eventId, state });
  } else if (refs.onChange !== undefined) {
    fail(line, `${name} 不支持 onChange`);
  }

  if (name === 'Button') {
    const state = refs.onClick;
    const value = props.setTo;
    if (state === undefined || !draft.states.has(state) || !isScalar(value)) {
      fail(line, 'Button 的 onClick 必须引用已声明状态，setTo 必须提供 JSON 标量');
    }
    delete props.setTo;
    const eventId = `e${draft.bindings.length + 1}`;
    props.onClick = eventId;
    draft.bindings.push({ nodeId, eventId, state, value });
  } else if (refs.onClick !== undefined) {
    fail(line, `${name} 不支持 onClick`);
  }

  for (const [prop, ref] of Object.entries(refs)) {
    if (prop === 'onChange' || prop === 'onClick') continue;
    const state = draft.states.get(ref);
    if (state !== undefined) {
      props[prop] = state;
      draft.targets.push({ nodeId, prop, state: ref });
      continue;
    }
    const output = draft.derived.get(ref) ?? fail(line, `引用 ${ref} 尚未声明`);
    if (typeof props.fallback !== output.kind) {
      fail(line, '组件的派生属性必须提供一个类型匹配的 fallback 字面量');
    }
    props[prop] = props.fallback;
    delete props.fallback;
    draft.targets.push({ nodeId, prop, output: ref });
  }
  return props;
}

function validationLine(
  error: Diagnostic,
  lines: ReadonlyMap<string, number>,
  tree: DraftNode,
  draft: DraftProgram,
  lastLine: number,
): number {
  const nodeLine = error.nodeId === undefined ? undefined : lines.get(error.nodeId);
  if (nodeLine !== undefined) return nodeLine;
  const target = /^\$\.(targets|bindings)\[(\d+)\]/u.exec(error.path);
  if (target !== null) {
    const entries = target[1] === 'targets' ? draft.targets : draft.bindings;
    return lines.get(entries[Number(target[2])]?.nodeId) ?? lastLine;
  }
  const path = /^\$\.root((?:\.children\[\d+\])*)/u.exec(error.path);
  if (path !== null) {
    let node = tree;
    for (const child of path[1].matchAll(/\.children\[(\d+)\]/gu)) {
      const next = node.children?.[Number(child[1])];
      if (next === undefined) break;
      node = next;
    }
    return lines.get(node.id) ?? lastLine;
  }
  return error.path === '$.answerId' ? 1 : lastLine;
}

export function compileItems(items: SourceItem[], answerId: string, final: boolean): ProgramSnapshot {
  const root: DraftNode & { children: DraftNode[] } = { id: 'root', type: 'Box', props: {}, children: [] };
  const stack: Container[] = [{ type: root.type, line: 1, children: root.children }];
  const lines = new Map([[root.id, 1]]);
  const draft: DraftProgram = { states: new Map(), derived: new Map(), targets: [], bindings: [] };

  function add(node: DraftNode, line: number): void {
    if (stack.length >= maxTemplateDepth) fail(line, `模板最多 ${maxTemplateDepth} 层`);
    stack[stack.length - 1].children.push(node);
    lines.set(node.id, line);
  }

  for (const item of items) {
    if (item.kind === 'state' || item.kind === 'derive') {
      const { name, line } = item;
      if (reservedNames.has(name) || draft.states.has(name) || draft.derived.has(name)) {
        fail(line, `状态与派生输出的名称不能保留或重复 ${name}`);
      }
      if (item.kind === 'state') {
        if (!isScalar(item.value)) fail(line, '状态初值必须是 JSON 标量');
        draft.states.set(name, item.value);
      } else {
        draft.derived.set(name, compileExpression(item.expression, line, draft.states));
      }
      continue;
    }

    if (item.kind === 'close') {
      const parent = stack[stack.length - 1];
      if (stack.length === 1 || parent.type !== item.name) fail(item.line, `没有匹配的起始标签 </${item.name}>`);
      stack.pop();
      continue;
    }

    const id = `n${lines.size}`;
    if (item.kind === 'markdown') {
      add({ id, type: 'Markdown', props: { content: item.content } }, item.line);
      continue;
    }

    const { name, line, selfClosing } = item;
    if (!components.has(name)) fail(line, `未知组件 ${name}`);
    const props = tagProps(item, id, draft);
    if (containers.has(name)) {
      const children: DraftNode[] = [];
      add({ id, type: name, props, children }, line);
      if (!selfClosing) stack.push({ type: name, line, children });
    } else {
      if (!selfClosing) fail(line, `${name} 必须使用自闭合标签`);
      add({ id, type: name, props }, line);
    }
  }

  if (final && stack.length > 1) {
    const { type, line } = stack[stack.length - 1];
    fail(line, `容器 <${type}> 缺少闭合标签`);
  }

  const fields = Array.from(draft.derived, ([name, output]) => `${JSON.stringify(name)}: ${output.code}`);
  const result = validateProgram({
    schemaVersion: 1,
    answerId,
    version: 1,
    states: Object.fromEntries(draft.states),
    source: `return {${fields.join(', ')}};`,
    outputs: [...draft.derived.keys()],
    root,
    targets: draft.targets,
    bindings: draft.bindings,
  });
  if (!result.ok) {
    const line = validationLine(result.error, lines, root, draft, items.at(-1)?.line ?? 1);
    throw new CompileError('validate', line, result.error.message);
  }
  return result.program;
}
