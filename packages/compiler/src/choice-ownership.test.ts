import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { parseSource } from '@iui/parser';
import type { StateValue } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { hasProtectedChoiceConflict, optionReader } from './option-edits';

function hasConflict(jsx: string, initial: StateValue = 'price'): boolean {
  const node = parseExpression(jsx, { plugins: ['jsx'] });
  if (!t.isJSXElement(node)) throw new Error('应为 JSX 元素');
  return hasProtectedChoiceConflict(node, new Map([['selection', { initial }]]));
}

describe('单选映射的原文事实', () => {
  it.each(['Select', 'RadioGroup', 'SegmentedControl', 'Combobox', 'Tabs'])('独立检查 %s 的读值与选项', type => {
    const choice = (fields: string) => `<${type} ${fields}/>`;
    const value = 'value={selection}';
    const options = 'options={[{label:"price",value:"quantity"}]}';
    expect(hasConflict(choice(`unknown size={false} ${value} ${options}`))).toBe(true);
    expect(hasConflict(choice(`${options} ${value} size={false} unknown`))).toBe(true);
    expect(hasConflict(choice(`${value} ${options}`), 'quantity')).toBe(false);
  });

  it('保护直接写在原文中的选择和已给出的重复标识', () => {
    expect(hasConflict('<Select value="price" options={["quantity"]}/>')).toBe(true);
    expect(hasConflict('<Select value={"price"} options={["quantity"]}/>')).toBe(true);
    expect(hasConflict('<Select value={selection} options={["price","price"]}/>')).toBe(true);
    expect(hasConflict('<Select value={selection} options={[{label:"原价",value:"price"},{label:"售价",value:"price"}]}/>')).toBe(true);
    expect(hasConflict('<Select value={selection} options={[{label:"单位",value:"price"},{label:"原价",value:"list"}]}/>')).toBe(false);
  });

  it('不将类型不兼容、缺失字段、派生表达式或多选判为单选标识冲突', () => {
    expect(hasConflict('<Select value={selection} options={["1","2"]}/>', 1)).toBe(false);
    expect(hasConflict('<Select value={selection} options={["true","false"]}/>', true)).toBe(false);
    expect(hasConflict('<Select value={selection}/>')).toBe(false);
    expect(hasConflict('<Select value={selection} options={choices}/>')).toBe(false);
    expect(hasConflict('<Select value={selection} options={["first", second]}/>')).toBe(false);
    expect(hasConflict('<Select value={selection ?? "quantity"} options={["quantity","total"]}/>')).toBe(false);
    expect(hasConflict('<Select value={local} options={["quantity","total"]}/>')).toBe(false);
    expect(hasConflict('<MultiSelect value={selection} options={["quantity","total"]}/>')).toBe(false);
  });
});

function narrowTarget(jsx: string, argumentsSource: string, final: boolean) {
  const source = ['```js live', `const [selection, setSelection] = useState(${argumentsSource});`, '```', jsx, ''].join('\n');
  const items = parseSource(source, true);
  const view = items.find(item => item.kind === 'jsx');
  if (!view) throw new Error('应识别原控件');
  return optionReader(items, [], source, 'legacy')(view.node, final);
}

describe('单选关联的窄编辑', () => {
  const choice = (options: string) => `<Select unknown onChange={setSelection} options={${options}} value={selection}/>`;

  it('已匹配的原选项或需要类型转换的读值不会等待', () => {
    expect(narrowTarget(choice('["price","quantity"]'), '"price"', false)).toBeUndefined();
    expect(narrowTarget(choice('["1","2"]'), '1', false)).toBeUndefined();
    expect(narrowTarget(choice('["1","2"]'), '1', true)).toBeUndefined();
  });

  it('不把不合契约的状态声明当成已确认的映射', () => {
    expect(narrowTarget(choice('["quantity","total"]'), '"price", 0', false)).toBeUndefined();
    expect(narrowTarget(choice('["quantity","total"]'), '"price", 0', true)).toBeUndefined();
  });

  it('真正冲突的字符串标识只关联原有标签，等待期间不发请求', () => {
    const jsx = choice('["quantity","total"]');
    expect(narrowTarget(jsx, '"price"', false)).toBe('waiting');
    expect(narrowTarget(jsx, '"price"', true)).toMatchObject({
      kind: 'option', input: { source: 'price', available: ['quantity', 'total'] },
    });
  });

  it.each(['["quantity","quantity"]', 'choices', '["quantity",/* 保留 */"total"]',
    '[{label:"数量",value:"quantity"},{label:"合计",value:"total"}]'])('无需等待无法执行的窄编辑 %s', options => {
    expect(narrowTarget(choice(options), '"price"', false)).toBeUndefined();
    expect(narrowTarget(choice(options), '"price"', true)).toBeUndefined();
  });
});
