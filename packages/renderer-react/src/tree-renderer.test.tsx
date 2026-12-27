// @vitest-environment jsdom

import * as views from '@iui/components';
import { componentTypes, type UIEvent, type UINode } from '@iui/protocol';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import recipe from '../../../fixtures/recipe.json';
import temperature from '../../../fixtures/temperature.json';
import { SourceCompiler } from '../../compiler/src/index';
import { RuntimeController, type RuntimeResult } from '../../runtime/src/index';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { prepareTree, TreeRenderer } from './index';
import { rendererRegistry } from './tree-renderer';

afterEach(cleanup);

function prepareValidTree(input: unknown) {
  const result = prepareTree(input);
  if (!result.ok) throw new Error(`${result.error.path}: ${result.error.message}`);
  return result.tree;
}

function formTree(value: string, checked: boolean, option: string, disabled = false) {
  return prepareValidTree({
    id: 'form', type: 'Row', props: {}, children: [
      {
        id: 'name', type: 'Input',
        props: { label: '名称', value, placeholder: '请输入名称', disabled, onChange: 'event_name' },
      },
      {
        id: 'include', type: 'Checkbox',
        props: { label: '加入清单', checked, disabled, onChange: 'event_include' },
      },
      {
        id: 'drink', type: 'Select',
        props: { label: '饮品', value: option, options: ['牛奶', '燕麦奶'], disabled, onChange: 'event_drink' },
      },
    ],
  });
}

function withSliderValue(tree: UINode, value: number): UINode {
  if (tree.type !== 'Box') throw new Error('预期组合样本根节点为 Box');
  return {
    ...tree,
    children: tree.children.map((child) => child.type === 'Slider'
      ? { ...child, props: { ...child.props, value } }
      : child),
  };
}

function readoutText(text: string) {
  return (_content: string, element: Element | null) =>
    element?.matches('.iui-value') === true && element.textContent === text;
}

describe('TreeRenderer', () => {
  it('registers exactly the node types declared by the protocol', () => {
    expect(Object.keys(rendererRegistry).sort()).toEqual([...componentTypes].sort());
  });

  it('updates a computed Card title and keeps the control and its binding across an append', async () => {
    const compiler = new SourceCompiler('card-heading', { protocol: 'legacy' });
    const first = compiler.append([
      '```js live',
      'const [name, setName] = useState("原稿");',
      '```',
      '<Card title={name.trim()}>',
      '  <Input label="文稿名称" value={name} onChange={setName} />',
      '  <Text content={"当前：" + name.trim()} />',
      '</Card>',
      '',
    ].join('\n'));
    expect(first.diagnostic).toBeUndefined();
    const card = first.snapshot?.root.children?.find(child => child.type === 'Card');
    expect(card).toBeDefined();
    expect(first.snapshot?.targets).toContainEqual({ nodeId: card?.id, prop: 'title', output: expect.any(String) });

    const controller = new RuntimeController('card-heading', await createQuickJSEngine());
    function currentTree() {
      const tree = controller.getSnapshot().tree;
      if (!tree) throw new Error('缺少当前结果树');
      return tree;
    }
    let write: Promise<RuntimeResult> | undefined;
    const onEvent = vi.fn((event: UIEvent) => { write = controller.dispatch(event, controller.getSnapshot().version); });
    try {
      expect(await controller.apply(first.snapshot)).toEqual({ status: 'committed' });
      const { rerender } = render(<TreeRenderer tree={currentTree()} onEvent={onEvent} />);
      const input = screen.getByRole<HTMLInputElement>('textbox', { name: '文稿名称' });
      expect(screen.getByRole('heading', { level: 2, name: '原稿' })).toBeTruthy();

      fireEvent.change(input, { target: { value: '终稿' } });
      expect(await write).toEqual({ status: 'committed' });
      rerender(<TreeRenderer tree={currentTree()} onEvent={onEvent} />);
      expect(screen.getByRole('heading', { level: 2, name: '终稿' })).toBeTruthy();
      expect(screen.getByText('当前：终稿')).toBeTruthy();

      fireEvent.change(input, { target: { value: ' ' } });
      expect(await write).toMatchObject({ status: 'rejected', diagnostic: { path: '$.root.children[0].props.title' } });
      expect(controller.getSnapshot().state.name).toBe('终稿');

      const next = compiler.append('<Text content="补充内容" />\n');
      expect(next.diagnostic).toBeUndefined();
      expect(next.snapshot?.bindings).toEqual(first.snapshot?.bindings);
      expect(await controller.apply(next.snapshot)).toEqual({ status: 'committed' });
      rerender(<TreeRenderer tree={currentTree()} onEvent={onEvent} />);
      expect(screen.getByRole('textbox', { name: '文稿名称' })).toBe(input);
      expect(input.value).toBe('终稿');
      expect(screen.getByRole('heading', { level: 2, name: '终稿' })).toBeTruthy();
      expect(screen.getByText('补充内容')).toBeTruthy();
    } finally {
      controller.dispose();
    }
  });

  it('isolates a display failure and retries after the leaf receives new content', () => {
    const tree = prepareValidTree({
      id: 'root', type: 'Row', props: {}, children: [
        { id: 'summary', type: 'Text', props: { content: '已显示' } },
        { id: 'note', type: 'Input', props: { label: '备注', value: '保留', onChange: 'edit' } },
      ],
    });
    if (tree.type !== 'Row') throw new Error('预期根节点为 Row');
    const [summary, note] = tree.children;
    if (summary.type !== 'Text') throw new Error('预期摘要节点为 Text');
    const renderText = rendererRegistry.Text;
    const fault = new Error('内部绘制错误');
    const spy = vi.spyOn(rendererRegistry, 'Text').mockImplementation((node, context) => {
      if (node.props.content === '触发绘制错误') throw fault;
      return renderText(node, context);
    });
    const update = (content: string): UINode => ({
      ...tree, children: [{ ...summary, props: { ...summary.props, content } }, note],
    });
    const onEvent = vi.fn();
    try {
      const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />, { onCaughtError: vi.fn() });
      const input = screen.getByRole<HTMLInputElement>('textbox', { name: '备注' });
      input.focus();
      input.setSelectionRange(0, 1);

      rerender(<TreeRenderer tree={update('触发绘制错误')} onEvent={onEvent} />);
      expect(screen.getByRole('status').textContent).toBe('此处内容暂时无法显示。');
      expect(screen.queryByText(fault.message)).toBeNull();
      expect(screen.getByRole('textbox', { name: '备注' })).toBe(input);
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1]);
      fireEvent.change(input, { target: { value: '继续编辑' } });
      expect(onEvent).toHaveBeenCalledWith({ type: 'input', nodeId: 'note', eventId: 'edit', value: '继续编辑' });

      rerender(<TreeRenderer tree={update('恢复显示')} onEvent={onEvent} />);
      expect(screen.getByText('恢复显示')).toBeDefined();
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.getByRole('textbox', { name: '备注' })).toBe(input);
    } finally {
      spy.mockRestore();
    }
  });

  it('retries a failed readout when only its external number changes', () => {
    const tree = prepareValidTree({
      id: 'root', type: 'Box', props: {}, children: [
        { id: 'quantity', type: 'Slider', props: { label: '数量', value: 6, onChange: 'update' } },
        { id: 'total', type: 'Value', props: { source: 'quantity', unit: '份' } },
      ],
    });
    const renderValue = views.Value;
    const spy = vi.spyOn(views, 'Value').mockImplementation((props) => {
      if (props.value === 6) throw new Error('内部读数绘制错误');
      return renderValue(props);
    });
    const onEvent = vi.fn();
    try {
      const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />, { onCaughtError: vi.fn() });
      const slider = screen.getByRole('slider', { name: '数量' });
      expect(screen.getByText('此处内容暂时无法显示。', { selector: '[role="status"]' })).toBeDefined();

      rerender(<TreeRenderer tree={withSliderValue(tree, 7)} onEvent={onEvent} />);
      expect(screen.getByText(readoutText('7 份'))).toBeDefined();
      expect(screen.queryByText('此处内容暂时无法显示。')).toBeNull();
      expect(screen.getByRole('slider', { name: '数量' })).toBe(slider);
    } finally {
      spy.mockRestore();
    }
  });

  it('moves the existing recipe groups and inserts text only in the requested group', () => {
    const tree = prepareValidTree(recipe);
    if (tree.type !== 'Box') throw new Error('预期食谱根节点为 Box');

    const grid = tree.children.find((child) => child.type === 'Grid');
    if (!grid) throw new Error('预期食谱含 Grid');
    const [dry, wet] = grid.children;
    if (dry.type !== 'Box' || wet.type !== 'Box') throw new Error('预期两个食材分组为 Box');

    const onEvent = vi.fn();
    const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);
    const dryGroup = screen.getByRole('heading', { name: '干料' }).parentElement!;
    const wetGroup = screen.getByRole('heading', { name: '湿料' }).parentElement!;
    const gridElement = dryGroup.parentElement!;
    const root = gridElement.parentElement!;
    const rootChildren = Array.from(root.children);
    const originalDryChildren = Array.from(dryGroup.children);
    const originalWetChildren = Array.from(wetGroup.children);
    expect(gridElement.children[0]).toBe(dryGroup);
    expect(gridElement.children[1]).toBe(wetGroup);

    const revisedGrid = {
      ...grid,
      children: [
        wet,
        {
          ...dry,
          children: [
            ...dry.children,
            { id: 'dry-mixing-note', type: 'Text', props: { content: '先将干料筛匀' } },
          ],
        },
      ],
    };
    const revisedTree = prepareValidTree({
      ...tree,
      children: tree.children.map((child) => child === grid ? revisedGrid : child),
    });
    rerender(<TreeRenderer tree={revisedTree} onEvent={onEvent} />);

    expect(root.children).toHaveLength(rootChildren.length);
    rootChildren.forEach((child, index) => expect(root.children[index]).toBe(child));
    expect(gridElement.children).toHaveLength(2);
    expect(gridElement.children[0]).toBe(wetGroup);
    expect(gridElement.children[1]).toBe(dryGroup);
    expect(dryGroup.children).toHaveLength(originalDryChildren.length + 1);
    expect(wetGroup.children).toHaveLength(originalWetChildren.length);
    originalDryChildren.forEach((child, index) => expect(dryGroup.children[index]).toBe(child));
    originalWetChildren.forEach((child, index) => expect(wetGroup.children[index]).toBe(child));
    expect(dryGroup.lastElementChild).toBe(within(dryGroup).getByText('先将干料筛匀'));
    expect(screen.getAllByText('先将干料筛匀')).toHaveLength(1);
  });

  it('重用未变化的分组，同时更新跨组数值、保留重排行实例并使用新回调', () => {
    const tree = prepareValidTree({
      id: 'root', type: 'Box', props: {}, children: [
        { id: 'amount', type: 'Slider', props: { label: '数量', onChange: 'adjust', value: 2 } },
        {
          id: 'readout', type: 'Row', props: {}, children: [
            { id: 'total', type: 'Value', props: { source: 'amount', scale: 3, unit: '元' } },
          ],
        },
        {
          id: 'reference', type: 'Row', props: {}, children: [
            { id: 'note', type: 'Input', props: { label: '备注', onChange: 'edit', value: '保留' } },
          ],
        },
      ],
    });
    if (tree.type !== 'Box' || tree.children[0].type !== 'Slider') throw new Error('样本需要容器与滑块');
    const [slider, readout, reference] = tree.children;
    const onEvent = vi.fn();
    const renderRow = vi.spyOn(rendererRegistry, 'Row');
    try {
      const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);
      expect(renderRow).toHaveBeenCalledTimes(2);
      const input = screen.getByRole<HTMLInputElement>('textbox', { name: '备注' });
      const result = screen.getByText(readoutText('6 元'));
      input.focus();
      input.setSelectionRange(0, 1);

      const next: UINode = {
        ...tree,
        children: [reference, { ...slider, props: { ...slider.props, value: 4 } }, readout],
      };
      rerender(<TreeRenderer tree={next} onEvent={onEvent} />);
      expect(renderRow).toHaveBeenCalledTimes(2);
      expect(screen.getByText(readoutText('12 元'))).toBe(result);
      expect(screen.getByRole('textbox', { name: '备注' })).toBe(input);
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1]);

      const updatedHandler = vi.fn();
      rerender(<TreeRenderer tree={next} onEvent={updatedHandler} />);
      fireEvent.change(input, { target: { value: '已编辑' } });
      expect(onEvent).not.toHaveBeenCalled();
      expect(updatedHandler).toHaveBeenCalledWith({ type: 'input', nodeId: 'note', eventId: 'edit', value: '已编辑' });
    } finally {
      renderRow.mockRestore();
    }
  });

  it.each([
    { range: {}, value: 20, expectedMin: '0', expectedMax: '100' },
    { range: { min: 1, max: 12 }, value: 3, expectedMin: '1', expectedMax: '12' },
    { range: { min: -20 }, value: 0, expectedMin: '-20', expectedMax: '100' },
  ])('renders native slider bounds $expectedMin–$expectedMax with value $value', (testCase) => {
    const tree = prepareValidTree({
      id: 'slider',
      type: 'Slider',
      props: { label: '调节数值', value: testCase.value, onChange: 'event_adjust', ...testCase.range },
    });
    render(<TreeRenderer tree={tree} onEvent={vi.fn()} />);

    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '调节数值' });
    expect(slider.min).toBe(testCase.expectedMin);
    expect(slider.max).toBe(testCase.expectedMax);
    expect(slider.valueAsNumber).toBe(testCase.value);
  });

  it('delivers the exact slider event with a numeric value', () => {
    const tree = prepareValidTree(recipe);
    const onEvent = vi.fn<(event: UIEvent) => void>();
    render(<TreeRenderer tree={tree} onEvent={onEvent} />);

    fireEvent.change(screen.getByRole('slider', { name: '份数' }), { target: { value: '4' } });
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'change', nodeId: 'servings', eventId: 'event_servings', value: 4 }],
    ]);
  });

  it('delivers a payload-free event per button click and ignores a disabled click', () => {
    const input = { id: 'add', type: 'Button', props: { label: '添加到清单', onClick: 'event_add' } };
    const onEvent = vi.fn<(event: UIEvent) => void>();
    const { rerender } = render(<TreeRenderer tree={prepareValidTree(input)} onEvent={onEvent} />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: '添加到清单' });
    fireEvent.click(button);
    fireEvent.click(button);

    const disabled = prepareValidTree({ ...input, props: { ...input.props, disabled: true } });
    rerender(<TreeRenderer tree={disabled} onEvent={onEvent} />);
    expect(button.disabled).toBe(true);
    fireEvent.click(button);

    expect(onEvent.mock.calls).toEqual([
      [{ type: 'click', nodeId: 'add', eventId: 'event_add' }],
      [{ type: 'click', nodeId: 'add', eventId: 'event_add' }],
    ]);
  });

  it('ignores changes to a disabled slider', () => {
    const tree = prepareValidTree({
      id: 'locked-slider',
      type: 'Slider',
      props: { label: '已锁定', value: 20, disabled: true, onChange: 'event_adjust' },
    });
    const onEvent = vi.fn();
    render(<TreeRenderer tree={tree} onEvent={onEvent} />);

    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '已锁定' });
    expect(slider.disabled).toBe(true);
    fireEvent.change(slider, { target: { value: '21' } });
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('maps document content, headings, separators and progress to their native semantics', () => {
    const tree = prepareValidTree({
      id: 'summary', type: 'Box', props: {}, children: [
        { id: 'heading', type: 'Heading', props: { content: '任务进度' } },
        { id: 'description', type: 'Markdown', props: { content: '## 当日计划' } },
        { id: 'divider', type: 'Divider', props: {} },
        { id: 'progress', type: 'Progress', props: { label: '完成比例', value: 72 } },
      ],
    });
    render(<TreeRenderer tree={tree} onEvent={vi.fn()} />);

    expect(screen.getByRole('heading', { name: '任务进度', level: 2 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '当日计划', level: 2 })).toBeTruthy();
    expect(screen.getByRole('separator').tagName).toBe('HR');
    const progress = screen.getByRole<HTMLProgressElement>('progressbar', { name: '完成比例' });
    expect(progress.value).toBe(72);
    expect(progress.max).toBe(100);
  });

  it('adapts form changes and uses the updated values supplied by the host', () => {
    const onEvent = vi.fn<(event: UIEvent) => void>();
    const { rerender } = render(<TreeRenderer tree={formTree('原味', false, '牛奶')} onEvent={onEvent} />);
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: '名称' });
    const include = screen.getByRole<HTMLInputElement>('checkbox', { name: '加入清单' });
    const drink = screen.getByRole('combobox', { name: '饮品' });
    expect(name.value).toBe('原味');
    expect(name.placeholder).toBe('请输入名称');
    expect(include.checked).toBe(false);
    expect(drink.textContent).toBe('牛奶');

    fireEvent.change(name, { target: { value: '燕麦松饼' } });
    fireEvent.click(include);
    fireEvent.click(drink);
    const menu = within(screen.getByRole('listbox'));
    expect(menu.getAllByRole('option').map((option) => option.textContent)).toEqual(['牛奶', '燕麦奶']);
    fireEvent.click(menu.getByRole('option', { name: '燕麦奶' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    rerender(<TreeRenderer tree={formTree('燕麦松饼', true, '燕麦奶')} onEvent={onEvent} />);
    expect(name.value).toBe('燕麦松饼');
    expect(include.checked).toBe(true);
    expect(drink.textContent).toBe('燕麦奶');

    fireEvent.click(include);
    rerender(<TreeRenderer tree={formTree('燕麦松饼', false, '燕麦奶')} onEvent={onEvent} />);
    expect(include.checked).toBe(false);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'input', nodeId: 'name', eventId: 'event_name', value: '燕麦松饼' }],
      [{ type: 'check', nodeId: 'include', eventId: 'event_include', value: true }],
      [{ type: 'select', nodeId: 'drink', eventId: 'event_drink', value: '燕麦奶' }],
      [{ type: 'check', nodeId: 'include', eventId: 'event_include', value: false }],
    ]);
  });

  it('keeps the selected option and focus on Escape, then emits once on keyboard confirmation', () => {
    const onEvent = vi.fn<(event: UIEvent) => void>();
    render(<TreeRenderer tree={formTree('原味', false, '牛奶')} onEvent={onEvent} />);
    const drink = screen.getByRole('combobox', { name: '饮品' });
    drink.focus();
    fireEvent.keyDown(drink, { key: 'Enter' });
    const oatMilk = screen.getByRole('option', { name: '燕麦奶' });
    fireEvent.keyDown(drink, { key: 'ArrowDown' });

    expect(drink.getAttribute('aria-activedescendant')).toBe(oatMilk.id);
    expect(oatMilk.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('牛奶');
    expect(drink.textContent).toBe('牛奶');
    fireEvent.keyDown(drink, { key: 'Escape' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(drink.textContent).toBe('牛奶');
    expect(document.activeElement).toBe(drink);
    expect(onEvent).not.toHaveBeenCalled();

    fireEvent.keyDown(drink, { key: 'Enter' });
    fireEvent.keyDown(drink, { key: 'ArrowDown' });
    fireEvent.keyDown(drink, { key: 'Enter' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(drink);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'select', nodeId: 'drink', eventId: 'event_drink', value: '燕麦奶' }],
    ]);
  });

  it('ignores events from disabled form controls', () => {
    const onEvent = vi.fn<(event: UIEvent) => void>();
    render(<TreeRenderer tree={formTree('原味', false, '牛奶', true)} onEvent={onEvent} />);
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: '名称' });
    const include = screen.getByRole<HTMLInputElement>('checkbox', { name: '加入清单' });
    const drink = screen.getByRole<HTMLButtonElement>('combobox', { name: '饮品' });
    expect(name.disabled && include.disabled && drink.disabled).toBe(true);

    fireEvent.change(name, { target: { value: '燕麦松饼' } });
    fireEvent.click(include);
    fireEvent.click(drink);
    fireEvent.keyDown(drink, { key: 'Enter' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('resolves a later nested slider and uses the current coefficients on each render', () => {
    const buildTree = (value: number, scale = 1.8) => prepareValidTree({
      id: 'root', type: 'Box', props: {}, children: [
        { id: 'scaled', type: 'Value', props: { source: 'slider', scale: 1 / 3, unit: '个' } },
        { id: 'fixed', type: 'Value', props: { value: 0, offset: 2.125, precision: 1, unit: '分' } },
        { id: 'shifted', type: 'Value', props: { source: 'slider', scale, offset: 32, unit: '°F' } },
        {
          id: 'inputs', type: 'Grid', props: {}, children: [
            { id: 'slider', type: 'Slider', props: { label: '当前输入', value, onChange: 'event_value' } },
          ],
        },
      ],
    });
    const onEvent = vi.fn();
    const { rerender } = render(<TreeRenderer tree={buildTree(3)} onEvent={onEvent} />);
    const scaled = screen.getByText(readoutText('1 个'));
    const shifted = screen.getByText(readoutText('37.40 °F'));
    expect(screen.getByText(readoutText('2.1 分'))).toBeTruthy();

    rerender(<TreeRenderer tree={buildTree(1)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('0.33 个'))).toBe(scaled);
    expect(screen.getByText(readoutText('33.80 °F'))).toBe(shifted);

    rerender(<TreeRenderer tree={buildTree(12)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('4 个'))).toBe(scaled);
    expect(screen.getByText(readoutText('53.60 °F'))).toBe(shifted);

    rerender(<TreeRenderer tree={buildTree(3)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('1 个'))).toBe(scaled);
    expect(screen.getByText(readoutText('37.40 °F'))).toBe(shifted);

    rerender(<TreeRenderer tree={buildTree(3, 2)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('1 个'))).toBe(scaled);
    expect(screen.getByText(readoutText('38 °F'))).toBe(shifted);
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('recalculates every recipe ingredient at six servings and restores the initial quantities', () => {
    const tree = prepareValidTree(recipe);
    const onEvent = vi.fn();
    const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);
    const ingredients = [
      ['普通面粉', '150 克', '300 克'],
      ['泡打粉', '6 克', '12 克'],
      ['细砂糖', '15 克', '30 克'],
      ['盐', '1 克', '2 克'],
      ['牛奶', '180 毫升', '360 毫升'],
      ['鸡蛋', '1 个', '2 个'],
      ['融化的无盐黄油', '20 克', '40 克'],
    ];
    const expectAmount = (label: string, amount: string) => {
      const row = screen.getByText(label).parentElement!;
      expect(within(row).getByText(readoutText(amount))).toBeTruthy();
    };

    ingredients.forEach(([label, initial]) => expectAmount(label, initial));
    rerender(<TreeRenderer tree={withSliderValue(tree, 6)} onEvent={onEvent} />);
    ingredients.forEach(([label, , doubled]) => expectAmount(label, doubled));
    rerender(<TreeRenderer tree={withSliderValue(tree, 1)} onEvent={onEvent} />);
    expectAmount('普通面粉', '50 克');
    expectAmount('鸡蛋', '0.33 个');
    rerender(<TreeRenderer tree={withSliderValue(tree, 12)} onEvent={onEvent} />);
    expectAmount('普通面粉', '600 克');
    expectAmount('鸡蛋', '4 个');
    rerender(<TreeRenderer tree={withSliderValue(tree, 3)} onEvent={onEvent} />);
    ingredients.forEach(([label, initial]) => expectAmount(label, initial));
  });

  it('renders the temperature fixture at zero, an intermediate value and the upper bound', () => {
    const tree = prepareValidTree(temperature);
    const onEvent = vi.fn();
    const { rerender } = render(<TreeRenderer tree={tree} onEvent={onEvent} />);
    const result = screen.getByText(readoutText('68 °F'));

    rerender(<TreeRenderer tree={withSliderValue(tree, 0)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('32 °F'))).toBe(result);
    rerender(<TreeRenderer tree={withSliderValue(tree, 30)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('86 °F'))).toBe(result);
    rerender(<TreeRenderer tree={withSliderValue(tree, 100)} onEvent={onEvent} />);
    expect(screen.getByText(readoutText('212 °F'))).toBe(result);
  });

  it.each(['missing', 'text'])('rejects a Value reference to %s before rendering', (source) => {
    const result = prepareTree({
      id: 'root', type: 'Box', props: {}, children: [
        { id: 'readout', type: 'Value', props: { source } },
        { id: 'text', type: 'Text', props: { content: '说明' } },
      ],
    });
    expect(result).toMatchObject({
      ok: false,
      error: { path: '$.children[0].props.source', nodeId: 'readout' },
    });
  });

  it('rejects a tree with undeclared props at the public preparation entry point', () => {
    const result = prepareTree({ id: 'box', type: 'Box', props: { style: { display: 'none' } } });
    expect(result).toMatchObject({ ok: false, error: { path: '$.props.style', nodeId: 'box' } });
  });
});
