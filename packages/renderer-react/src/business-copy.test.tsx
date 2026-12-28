// @vitest-environment jsdom

import { CopyButton } from '@iui/components';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareTree, TreeRenderer } from './index';

const writeText = vi.fn<(text: string) => Promise<void>>();
const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(navigator, 'clipboard', original);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

const value = (n: number, precision?: number) => ({ id: 'readout', type: 'Value', props: {
  value: n, prefix: '$', ...(precision === undefined ? {} : { precision }),
} });

function renderReport(text: string, ...items: unknown[]) {
  const parsed = prepareTree({ id: 'panel', type: 'Box', props: {}, children: [
    ...items, { id: 'export', type: 'CopyButton', props: { text, label: '复制结果' } },
  ] });
  if (!parsed.ok) throw Error(parsed.error.message);
  return <TreeRenderer tree={parsed.tree} onEvent={() => {}} />;
}

async function copy(container: HTMLElement, name = '复制结果') {
  await act(async () => { fireEvent.click(within(container).getByRole('button', { name })); });
  return writeText.mock.calls.at(-1)?.[0];
}

it('按当前界面导出嵌套业务数值，同一次操作使用最新状态和精度', async () => {
  const report = (tasks: number) => {
    const totalCost = tasks * (0.12 + 0.03 + 0.018);
    const text = JSON.stringify({ tasks, result: { totalCost, remaining: 30 - totalCost }, note: '18.479999999999997' });
    return renderReport(text, value(totalCost, 2));
  };
  const view = render(<StrictMode>{report(100)}</StrictMode>);
  expect(writeText).not.toHaveBeenCalled();
  expect(view.container.querySelector('.iui-value')?.textContent).toBe('$16.80');
  expect(JSON.parse((await copy(view.container))!)).toEqual({
    tasks: 100, result: { totalCost: 16.8, remaining: 13.2 }, note: '18.479999999999997',
  });
  view.rerender(<StrictMode>{report(110)}</StrictMode>);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('.iui-value')?.textContent).toBe('$18.48');
  expect(JSON.parse((await copy(view.container))!)).toEqual({
    tasks: 110, result: { totalCost: 18.48, remaining: 11.52 }, note: '18.479999999999997',
  });
});

it('精度随回答、挂载和展开状态变化，不能把同值的冲突精度按顺序套用', async () => {
  const text = '{"value":1.23456}';
  const first = render(renderReport(text, value(1.23456, 3), {
    id: 'closed', type: 'Disclosure', props: { label: '对照', defaultOpen: false },
    children: [{ ...value(1.23456, 1), id: 'alt' }],
  }));
  const second = render(renderReport(text, value(1.23456, 0)));
  expect(await copy(first.container)).toBe('{"value":1.235}');
  expect(await copy(second.container)).toBe('{"value":1}');
  fireEvent.click(screen.getByText('对照'));
  expect(await copy(first.container)).toBe(text);
  first.rerender(renderReport(text, { id: 'off', type: 'Show', props: { when: false }, children: [value(1.23456, 1)] }));
  expect(await copy(first.container)).toBe(text);
  expect(await copy(second.container)).toBe('{"value":1}');
});

it('保留同一回答中的用户输入，原文复制不经过业务格式化', async () => {
  const note = '费用 $1.005';
  const raw = '{"result":18.479999999999997}';
  const report = render(renderReport('总费用 $1.005\n备注 ' + note,
    value(1.005), { id: 'notes', type: 'Textarea', props: { label: '备注', value: note, onChange: 'edit' } }));
  const source = render(<CopyButton label="复制原文" text={raw} />);
  expect(await copy(report.container)).toBe('总费用 $1.01\n备注 ' + note);
  expect(await copy(source.container, '复制原文')).toBe(raw);
});

it('剪贴板被拒绝时仍反馈失败，不重试写入', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'));
  const report = render(renderReport('{"amount":1.005}', value(1.005)));
  await copy(report.container);
  expect(await screen.findByText('复制失败')).toBeDefined();
  expect(writeText).toHaveBeenCalledTimes(1);
});

it('复制变换后的读数及百分比，精确输入值不作为输出舍入', async () => {
  const view = render(renderReport(JSON.stringify([2 / 3, 6.789, 61.596, 1.23456]),
    { id: 'slider', type: 'Slider', props: { label: '分子', value: 2, min: 0, max: 4, onChange: 'setN' } },
    { id: 'scaled', type: 'Value', props: { source: 'slider', scale: 1 / 3, precision: 4 } },
    { id: 'chart', type: 'BarChart', props: { label: '投入', labels: ['一月', '二月'], values: [6.789, 2] } },
    { id: 'progress', type: 'Progress', props: { label: '预算进度', value: 61.596 } },
    { id: 'precise', type: 'NumberInput', props: { label: '数量', value: 1.23456, min: 0, max: 10, onChange: 'setK' } },
    value(1.23456, 2)));
  // 先等真实的 NumberInput 懒加载完成，再核对精确输入的复制边界。
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(screen.getByRole('spinbutton', { name: '数量' })).toBeDefined();
  expect(view.container.textContent).toContain('0.6667');
  expect(view.container.textContent).toContain('6.79');
  expect(view.container.textContent).toContain('61.60%');
  expect(await copy(view.container)).toBe('[0.6667,6.79,61.60,1.23456]');
});
