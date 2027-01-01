import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { BlockSourceParser, parseSource, type SourceItem } from '@iui/parser';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { CompileError, CompileLimitError } from './diagnostic';
import { compileItems, inspectPlan } from './program';
import { collectViewFaults, viewCandidate, viewReadPath } from './view-recovery';

function parse(protocol: ModelProtocol, jsx: string, js = '') {
  const raw = protocol === 'json' ? JSON.stringify({ blocks: [...(js ? [{ js }] : []), { jsx }] })
    : protocol === 'cfg' ? (js ? `@@js\n${js}\n@@end\n` : '') + `@@jsx\n${jsx}\n@@end\n`
    : (js ? ['\x60\x60\x60js live', js, '\x60\x60\x60', ''].join('\n') : '') + jsx;
  const items = protocol === 'legacy' ? parseSource(raw, true) : new BlockSourceParser(protocol).read(raw, true);
  return { raw, items };
}

function firstError(items: SourceItem[]): CompileError {
  try {
    compileItems(items, 'view-recovery-test');
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error('需要定位动态槽中的故障');
}

function element(source: string): t.JSXElement {
  const node = parseExpression(source, { plugins: ['jsx'] });
  if (!t.isJSXElement(node)) throw new Error('需要候选 JSX 元素');
  return node;
}

const script = 'const [day, setDay] = useState("2030-05-06");';
const brokenDate = '<DatePicker key={rowId} label={true} value={display} onChange={setDay} />';
const fixedDate = brokenDate.replace('label={true}', 'label="交付日期"');
const brokenText = '<Text content="同槽仍错误" unknown />';
const separate = '<Text content="另一个槽" notSupported />';
const faultyView = `<Box>{[1].map(rowId => {
  const display = day.trim();
  return <Box>${brokenDate}${brokenText}</Box>;
})}{${separate}}</Box>`;

describe.each(modelProtocols)('%s 动态槽独立故障', protocol => {
  it('记录同槽旧故障并使用原词法别名与业务键验证候选', () => {
    const { items, raw } = parse(protocol, faultyView, script);
    const before = JSON.stringify(items);
    const first = firstError(items);
    const { errors, context } = collectViewFaults(items, first, 4);
    expect(errors[0]).toBe(first);
    expect(errors.map(error => error.viewSite?.node.start)).toEqual([
      raw.indexOf('<Text'), raw.indexOf('<DatePicker'),
    ]);
    expect(errors.map(error => error.attribute)).toEqual(['unknown', 'label']);
    expect(errors.every(error => error.viewOffset === first.viewOffset)).toBe(true);
    expect(context).toBeDefined();
    expect(JSON.stringify(context)).toBe('{}');

    const node = errors[1].viewSite!.node;
    const value = node.openingElement.attributes.find(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'value' }));
    if (!t.isJSXAttribute(value) || !t.isJSXExpressionContainer(value.value) || !t.isExpression(value.value.expression)) {
      throw new Error('需要定位日期读值');
    }
    const read = viewReadPath(context!, { ...value.value.expression });
    expect(read?.node).toBe(value.value.expression);
    expect(read?.scope.getBinding('display')?.path.node).toMatchObject({
      type: 'VariableDeclarator',
      init: { type: 'CallExpression', callee: { object: { name: 'day' }, property: { name: 'trim' } } },
    });
    expect(read?.scope.getBinding('rowId')?.kind).toBe('param');

    const candidate = viewCandidate(context!, node, element(fixedDate));
    const scripts = items.filter(item => item.kind === 'script');
    const compiled = compileItems([...scripts, { kind: 'jsx', node: candidate, line: 1 }], 'view-recovery-test');
    const region = inspectPlan(compiled).views?.[0];
    expect(region?.templates).toMatchObject([
      { type: 'Box' }, { type: 'DatePicker', props: { label: '交付日期' }, writes: ['day'] },
    ]);
    expect(region?.source).toContain('[rowId]');
    expect(region?.source).toContain('day.trim()');
    expect(JSON.stringify(items)).toBe(before);
    expect(() => viewCandidate(context!, element(separate), element(fixedDate))).toThrow(TypeError);
  });
});

it('超出独立故障额度时沿用编译器的限制错误', () => {
  const { items } = parse('cfg', faultyView, script);
  const first = firstError(items);
  expect(() => collectViewFaults(items, first, 1)).toThrow(CompileLimitError);
  const existing = new CompileLimitError('compile', first.line, '执行预算已超出', first.column);
  expect(() => collectViewFaults(items, existing, 4)).toThrow(existing);
});

it('父节点与子节点的重叠故障不能作为两个独立编辑', () => {
  const { items } = parse('cfg', `<Box>{<Box gap={true}>${brokenText}</Box>}</Box>`);
  const first = firstError(items);
  const { context, errors } = collectViewFaults(items, first, 4);
  expect(errors).toEqual([first]);
  expect(context).toBeDefined();
  const replacement = viewCandidate(context!, first.viewSite!.node, element('<Text content="已修复"/>'));
  const remaining = firstError([{ kind: 'jsx', node: replacement, line: 1 }]);
  expect(remaining.attribute).toBe('gap');
});

it('槽表达式本身为故障元素时可在同一位置验证替换', () => {
  const { items } = parse('cfg', `<Box>{${brokenText}}</Box>`);
  const first = firstError(items);
  const { context, errors } = collectViewFaults(items, first, 1);
  expect(errors).toEqual([first]);
  const replacement = viewCandidate(context!, first.viewSite!.node, element('<Text content="已修复"/>'));
  const program = compileItems([{ kind: 'jsx', node: replacement, line: 1 }], 'view-recovery-test');
  expect(inspectPlan(program).views?.[0].templates).toMatchObject([{ type: 'Text', props: { content: '已修复' } }]);
});

it('位置无法与原文中的动态槽对应时不构造上下文', () => {
  const { items } = parse('cfg', faultyView, script);
  const real = firstError(items);
  const detached = Object.assign(new CompileError('compile', real.line, real.message), {
    viewOffset: real.viewOffset! + 1, viewSite: real.viewSite,
  });
  expect(collectViewFaults(items, detached, 4)).toEqual({ errors: [detached] });
});
