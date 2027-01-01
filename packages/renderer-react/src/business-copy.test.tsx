// @vitest-environment jsdom

import { CopyButton } from '@iui/components';
import { formatNumber } from '@iui/protocol';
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
  const previous = writeText.mock.calls.length;
  await act(async () => { fireEvent.click(within(container).getByRole('button', { name })); });
  expect(writeText).toHaveBeenCalledTimes(previous + 1);
  return writeText.mock.calls[previous][0];
}

it('按显式精度导出最新的业务金额，保留同值编号与 JSON 类型', async () => {
  const report = (tasks: number) => {
    const totalCost = tasks * (0.12 + 0.03 + 0.018);
    const precision = 2;
    const text = JSON.stringify({
      tasks, result: { totalCost: Number(formatNumber(totalCost, precision)), remaining: Number(formatNumber(30 - totalCost, precision)) },
      id: totalCost, note: '18.479999999999997',
    });
    return renderReport(text, value(totalCost, precision));
  };
  const view = render(<StrictMode>{report(100)}</StrictMode>);
  expect(writeText).not.toHaveBeenCalled();
  expect(view.container.querySelector('.iui-value')?.textContent).toBe('$16.80');
  expect(JSON.parse(await copy(view.container))).toEqual({
    tasks: 100, result: { totalCost: 16.8, remaining: 13.2 }, id: 16.799999999999997, note: '18.479999999999997',
  });
  view.rerender(<StrictMode>{report(110)}</StrictMode>);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('.iui-value')?.textContent).toBe('$18.48');
  expect(JSON.parse(await copy(view.container))).toEqual({
    tasks: 110, result: { totalCost: 18.48, remaining: 11.52 }, id: 18.479999999999997, note: '18.479999999999997',
  });
});

it('逐字复制 JSON，显示精度与展开状态不改写其中的数字词元', async () => {
  const text = String.raw`{
  "value": 1.23456,
  "id": 9007199254740993,
  "note": "cache \"1.23456\" \n",
  "value": [0.30000000000000004, 1e-13, 15.0]
}`;
  const first = render(renderReport(text, value(1.23456, 3), {
    id: 'closed', type: 'Disclosure', props: { label: '对照', defaultOpen: false },
    children: [{ ...value(1.23456, 1), id: 'alt' }],
  }));
  const second = render(renderReport(text, value(1.23456, 0)));
  expect(await copy(first.container)).toBe(text);
  expect(await copy(second.container)).toBe(text);
  fireEvent.click(screen.getByText('对照'));
  expect(await copy(first.container)).toBe(text);
  first.rerender(renderReport(text, { id: 'off', type: 'Show', props: { when: false }, children: [value(1.23456, 1)] }));
  expect(await copy(first.container)).toBe(text);
  expect(await copy(second.container)).toBe(text);
});

it('仅格式化调用方指定的文本金额，逐字保留同值编号、备注和原文', async () => {
  const note = '费用 $1.005';
  const raw = '{"result":18.479999999999997}';
  const report = render(renderReport(`总费用 $${formatNumber(1.005)}\r\n编号：1.005\n参考 $1.005\n备注 ${note}`,
    value(1.005), { id: 'notes', type: 'Textarea', props: { label: '备注', value: note, onChange: 'edit' } }));
  const source = render(<CopyButton label="复制原文" text={raw} />);
  expect(report.container.querySelector('.iui-value')?.textContent).toBe('$1.01');
  expect(await copy(report.container)).toBe('总费用 $1.01\r\n编号：1.005\n参考 $1.005\n备注 ' + note);
  expect(await copy(source.container, '复制原文')).toBe(raw);
});

it('剪贴板被拒绝时仍反馈失败，不重试写入', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'));
  const report = render(renderReport('{"amount":1.005}', value(1.005)));
  await copy(report.container);
  expect(await screen.findByText('复制失败')).toBeDefined();
  expect(writeText).toHaveBeenCalledTimes(1);
});

it('显式选择换算值、图表和百分比的精度，保留未经格式化的精确输入', async () => {
  const scale = 1 / 3;
  const precision = 4;
  const readings = `${formatNumber(2 * scale, precision)},${formatNumber(6.789)},${formatNumber(61.596)},1.23456`;
  const amount = formatNumber(1234.567, 2).replaceAll(',', '');
  const text = `{"readings":[${readings}],"amount":${amount},"id":9007199254740993,"label":"001.23456"}`;
  const view = render(renderReport(text,
    { id: 'slider', type: 'Slider', props: { label: '分子', value: 2, min: 0, max: 4, onChange: 'setN' } },
    { id: 'scaled', type: 'Value', props: { source: 'slider', scale, precision } },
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
  expect(await copy(view.container))
    .toBe('{"readings":[0.6667,6.79,61.60,1.23456],"amount":1234.57,"id":9007199254740993,"label":"001.23456"}');
});
