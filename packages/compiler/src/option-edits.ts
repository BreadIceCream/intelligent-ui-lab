import traverse, { type Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { SourceItem } from '@iui/parser';
import {
  choiceOptions, componentMetadata, isChoiceOptions, isOptionRepairInput, optionRepairProblem,
  type ModelProtocol, type RepairTargetInput, type StateValue, type UINode,
} from '@iui/protocol';
import type { DependencyIssue } from './dependencies';
import { CompileError } from './diagnostic';
import { attributeExpression, literalAttribute } from './expression-rules';

const visit = typeof traverse === 'function' ? traverse : (traverse as { default: typeof traverse }).default;

function choiceControl(node: t.JSXElement) {
  const opening = node.openingElement;
  if ((!opening.selfClosing && !node.closingElement) || !t.isJSXIdentifier(opening.name) ||
      !Object.hasOwn(componentMetadata, opening.name.name)) return;
  const { control, jsxFields: fields } = componentMetadata[opening.name.name as UINode['type']];
  if (control?.event !== 'onChange' || control.prop !== 'value' ||
      fields.value?.kind !== 'string' || fields.options?.kind !== 'option[]') return;
  return { control, optionsField: fields.options };
}

/** 原文已给出的单选标识不能随其它属性的故障扩大修复授权。 */
export function hasProtectedChoiceConflict(node: t.JSXElement, states: ReadonlyMap<string, { initial: StateValue }>): boolean {
  const choice = choiceControl(node);
  if (!choice) return false;
  const value = attributeExpression(node, choice.control.prop);
  const selected = t.isIdentifier(value) ? states.get(value.name)?.initial : t.isStringLiteral(value) ? value.value : undefined;
  const expression = attributeExpression(node, 'options');
  if (typeof selected !== 'string' || !expression) return false;
  try {
    const options = literalAttribute(expression, choice.optionsField);
    if (isChoiceOptions(options)) return !choiceOptions(options).some(option => option.value === selected);
    // 每项都有明确标识时，不能替原文决定保留哪个重复值或怎样统一映射。
    return Array.isArray(options) && options.length > 0 && options.every(option => isChoiceOptions([option]));
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return false;
  }
}

function programScope(items: SourceItem[]) {
  const statements: t.Statement[] = [];
  for (const item of items) {
    if (item.kind === 'script') statements.push(...item.body);
    if (item.kind === 'jsx') statements.push(t.expressionStatement(item.node));
  }
  // 只在发现符合窄编辑形状的单选项时建立一次当前回答的词法索引。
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
  if (!value.path.parentPath.isVariableDeclaration({ kind: 'const' }) || !t.isArrayPattern(id) || id.elements.length !== 2 ||
      !t.isIdentifier(id.elements[0], { name: state.name }) ||
      !t.isIdentifier(id.elements[1], { name: setter.name }) || !t.isCallExpression(init) ||
      !t.isIdentifier(init.callee, { name: 'useState' }) || init.arguments.length !== 1 ||
      !t.isStringLiteral(init.arguments[0])) return;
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
    const choice = choiceControl(node);
    if (!choice || node.openingElement.attributes.some(attribute =>
      !t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name))) return;
    const state = attributeExpression(node, choice.control.prop);
    const setter = attributeExpression(node, choice.control.event);
    const options = attributeExpression(node, 'options');
    if (!t.isIdentifier(state) || !t.isIdentifier(setter) || !t.isArrayExpression(options) ||
        !options.elements.every(element => t.isStringLiteral(element))) return;
    const available = options.elements.map(element => element.value);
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
    if (!final) return 'waiting' as const;
    return { start, end, line: loc.start.line, column: loc.start.column + 1, kind: 'option' as const, input };
  };
}

export function associateOption(input: RepairTargetInput, selection: string): string | undefined {
  if (!isOptionRepairInput(input) || !input.available.includes(selection)) return;
  // 不插入模型返回的源码。只用原显示名、原顺序以及已有的标识构造同质选项。
  return JSON.stringify(input.available.map(label => ({ label, value: label === selection ? input.source : label })));
}
