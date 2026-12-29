import traverse, { type Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import {
  componentMetadata, isOptionRepairInput, optionRepairProblem,
  type ModelProtocol, type RepairTargetInput, type UINode,
} from '@iui/protocol';
import type { DependencyIssue } from './dependencies';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

function controlFields(node: t.JSXElement) {
  const opening = node.openingElement;
  if ((!opening.selfClosing && !node.closingElement) || !t.isJSXIdentifier(opening.name) ||
      !Object.hasOwn(componentMetadata, opening.name.name)) return;
  const { control, jsxFields: fields } = componentMetadata[opening.name.name as UINode['type']];
  if (control?.event !== 'onChange' || control.prop !== 'value' ||
      fields.value?.kind !== 'string' || fields.options?.kind !== 'option[]') return;
  const expressions = new Map<string, t.Expression>();
  for (const attribute of opening.attributes) {
    if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) return;
    const value = attribute.value;
    if (t.isJSXExpressionContainer(value) && t.isExpression(value.expression)) {
      expressions.set(attribute.name.name, value.expression);
    }
  }
  const state = expressions.get(control.prop);
  const setter = expressions.get(control.event);
  const options = expressions.get('options');
  if (!t.isIdentifier(state) || !t.isIdentifier(setter) || !t.isArrayExpression(options) ||
      !options.elements.every(element => t.isStringLiteral(element))) return;
  return { state, setter, options, available: options.elements.map(element => element.value) };
}

function programScope(items: SourceItem[]) {
  const statements: t.Statement[] = [];
  for (const item of items) {
    if (item.kind === 'script') statements.push(...item.body);
    if (item.kind === 'jsx') statements.push(t.expressionStatement(item.node));
  }
  // 仅在收尾存在可疑的单选项时建立一次整份回答的词法索引。
  let scope: Scope | undefined;
  visit(t.file(t.program(statements)), {
    Program(path) { scope = path.scope; path.stop(); },
  });
  return scope;
}

// 仅允许该控件自己读取绑定。其他地方可以重置为原标识，不能还有另一个隐藏的取值协议。
function isolatedSelection(scope: Scope, state: t.Identifier, setter: t.Identifier) {
  const value = scope.getBinding(state.name);
  const write = scope.getBinding(setter.name);
  if (!value?.constant || !write?.constant || value.path !== write.path || !value.path.isVariableDeclarator()) return;
  const { id, init } = value.path.node;
  if (!t.isArrayPattern(id) || !t.isIdentifier(id.elements[0], { name: state.name }) ||
      !t.isIdentifier(id.elements[1], { name: setter.name }) || !t.isCallExpression(init) ||
      !t.isIdentifier(init.callee, { name: 'useState' }) || !t.isStringLiteral(init.arguments[0])) return;
  const token = init.arguments[0].value;
  if (value.referencePaths.length !== 1 || value.referencePaths[0].node.start !== state.start ||
      !write.referencePaths.some(path => path.node.start === setter.start)) return;
  for (const path of write.referencePaths) {
    if (path.node.start === setter.start) continue;
    const call = path.parentPath;
    if (!call?.isCallExpression() || path.key !== 'callee' || call.node.arguments.length !== 1 ||
        !t.isStringLiteral(call.node.arguments[0], { value: token })) return;
  }
  return token;
}

export function optionReader(items: SourceItem[], issues: readonly DependencyIssue[], raw: string, protocol: ModelProtocol) {
  let scope: Scope | undefined;
  return (node: t.JSXElement, final: boolean) => {
    const control = controlFields(node);
    if (!control) return;
    const { state, setter, options, available } = control;
    if (!final) return 'waiting' as const;
    const { start, end, loc } = options;
    if (start == null || end == null || !loc || issues.some(issue => issue.kind === 'syntax' ||
        issue.reads.includes(state.name) || issue.reads.includes(setter.name))) return;
    const literal = raw.slice(start, end);
    if (literal.length > 4096 || /\/\/|\/\*/u.test(protocol === 'json' ? JSON.parse(`"${literal}"`) : literal)) return;
    scope ??= programScope(items);
    const source = scope && isolatedSelection(scope, state, setter);
    if (!source) return;
    const input: RepairTargetInput = {
      id: `option-${start}-${end}`, kind: 'option', source, available, required: [], problem: optionRepairProblem,
    };
    if (!isOptionRepairInput(input)) return;
    return { start, end, line: loc.start.line, column: loc.start.column + 1, kind: 'option' as const, input };
  };
}

export function associateOption(input: RepairTargetInput, selection: string): string | undefined {
  if (!isOptionRepairInput(input) || !input.available.includes(selection)) return;
  // 不插入模型返回的源码。只用原显示名、原顺序以及已有的标识构造同质选项。
  return JSON.stringify(input.available.map(label => ({ label, value: label === selection ? input.source : label })));
}
