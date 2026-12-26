import type { Expression, JSXElement, Node } from '@babel/types';
import { parseSource, SourceError, type SourceItem } from '@iui/parser';
import { componentMetadata, validateProgram, type Diagnostic, type ProgramSnapshot, type UINode } from '@iui/protocol';
import { CompileError } from './diagnostic';
import { ScriptScope } from './expression';

const maxSourceBytes = 64 * 1024;
const maxTemplateDepth = 64;
const encoder = new TextEncoder();

type DraftNode = { id: string; type: string; props: Record<string, unknown>; children?: DraftNode[] };
type DraftProgram = Pick<ProgramSnapshot, 'targets' | 'bindings'>;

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

function at(node: Node) {
  return node.loc?.start.line ?? 1;
}

// Only literal data goes straight into the UI template. Expressions run in QuickJS.
function literal(node: Expression): unknown {
  switch (node.type) {
    case 'StringLiteral':
    case 'BooleanLiteral':
    case 'NumericLiteral': return node.value;
    case 'UnaryExpression':
      if (node.operator === '-' && node.argument.type === 'NumericLiteral') return -node.argument.value;
      break;
    case 'ArrayExpression':
      return node.elements.map(item => {
        if (!item || item.type === 'SpreadElement') fail(at(node), '静态数组不能有空项或展开操作');
        const value = literal(item);
        if (value === undefined) fail(at(item), '组件的数组属性仅支持字面量');
        return value;
      });
  }
  return undefined;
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

export function compileItems(items: SourceItem[], answerId: string): ProgramSnapshot {
  const root = { id: 'root', type: 'Box', props: {}, children: [] as DraftNode[] };
  const lines = new Map([[root.id, 1]]);
  const scope = new ScriptScope();
  const draft: DraftProgram = { targets: [], bindings: [] };
  const outputs = new Map<string, string>();

  function makeNode(type: string, line: number): DraftNode {
    if (lines.size >= 1024) fail(line, '模板最多 1024 个节点');
    const id = `n${lines.size}`;
    lines.set(id, line);
    return { id, type, props: Object.create(null) };
  }

  function bind(node: DraftNode, prop: string, code: string, name?: string) {
    let key = name ?? `$out${outputs.size}`;
    if (outputs.has(key) && outputs.get(key) !== code) key = `$out${outputs.size}`;
    while (outputs.has(key) && outputs.get(key) !== code) key += '_';
    outputs.set(key, code);
    draft.targets.push({ nodeId: node.id, prop, output: key });
  }

  function element(jsx: JSXElement, depth: number): DraftNode {
    const start = jsx.openingElement;
    if (depth > maxTemplateDepth) fail(at(start), '模板最多 64 层');
    if (start.name.type !== 'JSXIdentifier') fail(at(start), '只能使用注册的组件名');
    const type = start.name.name;
    if (!Object.hasOwn(componentMetadata, type)) fail(at(start), `未知组件 ${type}`);
    const { fields, container, control } = componentMetadata[type as UINode['type']];
    const node = makeNode(type, at(start));
    const { props, id: nodeId } = node;
    let handler: Expression | undefined;
    let controlState: string | undefined;
    const seen = new Set<string>();
    for (const attribute of start.attributes) {
      if (attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier') {
        fail(at(attribute), '不支持展开或命名空间属性');
      }
      const key = attribute.name.name;
      if (seen.has(key)) fail(at(attribute), `重复属性 ${key}`);
      seen.add(key);
      if (!Object.hasOwn(fields, key) || key === 'source') fail(at(attribute), `不支持的属性 ${key}`);
      const field = fields[key];
      if (attribute.value == null) {
        if (field.kind !== 'boolean') fail(at(attribute), '该属性需要显式赋值');
        props[key] = true;
        continue;
      }
      const expr = attribute.value.type === 'JSXExpressionContainer' ? attribute.value.expression : attribute.value;
      if (expr.type === 'JSXEmptyExpression') fail(at(attribute), '属性表达式不能为空');
      if (key === control?.event) {
        handler = expr;
        continue;
      }
      const value = literal(expr);
      if (value !== undefined) {
        props[key] = value;
        continue;
      }
      if (!field.target) fail(at(attribute), `${key} 不允许动态绑定`);
      if (expr.type === 'Identifier' && scope.states.has(expr.name)) {
        props[key] = scope.states.get(expr.name);
        draft.targets.push({ nodeId, prop: key, state: expr.name });
        if (control?.event === 'onChange' && key === control.prop) controlState = expr.name;
      } else {
        const code = scope.expression(expr);
        props[key] = field.sample;
        bind(node, key, code, expr.type === 'Identifier' ? expr.name : undefined);
      }
    }

    if (control) {
      if (!handler) fail(at(start), `缺少 ${control.event}`);
      if (control.event === 'onChange' && !controlState) fail(at(start), `${control.prop} 必须绑定已声明状态`);
      const eventId = `e${draft.bindings.length + 1}`;
      props[control.event] = eventId;
      draft.bindings.push({ nodeId, eventId, ...scope.action(handler, controlState) });
    }

    if (container) {
      node.children = [];
      for (const child of jsx.children) {
        if (child.type === 'JSXElement') node.children.push(element(child, depth + 1));
        else if (child.type !== 'JSXText' || child.value.trim()) fail(at(child), '容器中的文本请使用 Text 组件');
      }
    } else if (!start.selfClosing) {
      const key = type === 'Button' ? 'label' : 'content';
      if (!Object.hasOwn(fields, key) || seen.has(key)) fail(at(start), '此组件不能再添加子内容');
      const parts: string[] = [];
      let dynamic = false;
      for (const child of jsx.children) {
        if (child.type === 'JSXText') parts.push(JSON.stringify(child.value));
        else if (child.type === 'JSXExpressionContainer' && child.expression.type !== 'JSXEmptyExpression') {
          dynamic = true;
          parts.push(`(${scope.expression(child.expression)})`);
        } else fail(at(child), '文本子内容只允许文字和表达式');
      }
      if (dynamic) {
        if (!fields[key].target) fail(at(start), '此组件只支持静态子内容');
        props[key] = fields[key].sample;
        bind(node, key, ['""', ...parts].join(' + '));
      } else props[key] = jsx.children.map(child => child.type === 'JSXText' ? child.value : '').join('');
    }
    return node;
  }

  for (const item of items) {
    if (item.kind === 'script') scope.add(item.body);
    else if (item.kind === 'jsx') root.children.push(element(item.node, 2));
    else {
      const node = makeNode('Markdown', item.line);
      node.props.content = item.content;
      root.children.push(node);
    }
  }

  const result = validateProgram({
    schemaVersion: 1, answerId, version: 1, root, ...draft,
    states: Object.fromEntries(scope.states), source: scope.source(outputs), outputs: [...outputs.keys()],
  });
  if (!result.ok) {
    const line = validationLine(result.error, lines, root, draft, items.at(-1)?.line ?? 1);
    throw new CompileError('validate', line, result.error.message);
  }
  return result.program;
}
