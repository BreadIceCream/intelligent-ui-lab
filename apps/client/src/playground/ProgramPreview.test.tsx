// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ExecutionEngine } from '@iui/runtime';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Playground } from './Playground';

const { disposeEngine } = vi.hoisted(() => ({ disposeEngine: vi.fn() }));

vi.mock('../runtime-engine', async () => {
  const { RuntimeController } = await import('@iui/runtime');
  const { createQuickJSEngine } = await import('../../../../packages/runtime/src/quickjs');

  // 在无浏览器 Worker 的测试环境中用同一个 QuickJS 引擎执行快照。
  class WorkerEngine implements ExecutionEngine {
    private readonly engine = createQuickJSEngine();

    async evaluate(...args: Parameters<ExecutionEngine['evaluate']>) {
      return (await this.engine).evaluate(...args);
    }

    dispose() {
      disposeEngine();
      void this.engine.then(engine => engine.dispose());
    }
  }

  return { RuntimeController, WorkerEngine };
});

beforeEach(() => { window.history.replaceState(null, '', '/#components'); });
afterEach(() => {
  cleanup();
  disposeEngine.mockClear();
  window.history.replaceState(null, '', '/');
});

function chooseSample(name: string) {
  const open = screen.queryByRole('button', { name: '打开组件目录' });
  if (open) fireEvent.click(open);
  fireEvent.click(within(screen.getByLabelText('组件目录')).getByText(name, { exact: true }));
}

function expectReadings(...expected: string[]) {
  const preview = screen.getByTestId('tree-preview');
  expect([...preview.querySelectorAll('.iui-value')].map(node => node.textContent)).toEqual(expected);
}

function reportedEvent() {
  return JSON.parse(screen.getByTestId('latest-event').textContent ?? 'null');
}

it('手冲实验在组件库中用真实 QuickJS 联动控件、图表、明细和重置', async () => {
  render(<Playground />);
  chooseSample('手冲实验筛选');
  fireEvent.click(screen.getByLabelText('打开检查器', { selector: 'button' }));
  expect(screen.getByLabelText('程序快照 JSON', { selector: 'textarea' })).toBeDefined();
  // 程序提交后，按需加载的双滑块可能还没挂载。整个初始化沿用原来的时间预算。
  const upper = await screen.findByRole('slider', { name: '冲煮水温上限' }, { timeout: 10000 });
  const preview = within(screen.getByTestId('tree-preview'));
  const table = preview.getByRole('table', { name: '符合条件的配方明细' });
  expectReadings('6 组', '84.8 分');
  expect(within(table).getAllByRole('row')).toHaveLength(7);

  expect(preview.getByRole('slider', { name: '冲煮水温上限' })).toBe(upper);
  fireEvent.keyDown(upper, { key: 'ArrowLeft' });
  await waitFor(() => expectReadings('5 组', '84.6 分'));
  expect(reportedEvent()).toEqual({ type: 'range', nodeId: 'brew-temperature', eventId: 'update_brew_temperature', value: [90, 95] });
  expect(within(table).queryByRole('cell', { name: '蕙兰 B' })).toBeNull();

  fireEvent.click(preview.getByRole('button', { name: '移除耶加雪菲' }));
  await waitFor(() => expectReadings('3 组', '83.7 分'));
  expect(reportedEvent()).toEqual({ type: 'multiSelect', nodeId: 'brew-origins', eventId: 'update_brew_origins', value: ['baoshan', 'huila'] });

  fireEvent.click(preview.getByRole('combobox', { name: '用时上限' }));
  fireEvent.click(screen.getByRole('option', { name: '2 分 30 秒' }));
  await waitFor(() => expectReadings('1 组', '84.0 分'));
  expect(reportedEvent()).toEqual({ type: 'select', nodeId: 'brew-time', eventId: 'update_brew_time', value: '150' });
  expect(preview.getByRole('combobox', { name: '用时上限' }).textContent).toBe('2 分 30 秒');
  const chart = preview.getByRole('figure', { name: '命中配方 · 水温与评分' });
  expect(chart.textContent).toContain('蕙兰 A');
  expect(chart.textContent).not.toContain('保山 B');
  expect(within(table).getAllByRole('row')).toHaveLength(2);

  fireEvent.change(preview.getByRole('spinbutton', { name: '单杯预算上限' }), { target: { value: '4' } });
  expect(await preview.findByText('没有匹配的配方')).toBeDefined();
  expectReadings('0 组');
  expect(reportedEvent()).toEqual({ type: 'change', nodeId: 'brew-budget', eventId: 'update_brew_budget', value: 4 });
  expect(preview.queryByRole('figure', { name: '命中配方 · 水温与评分' })).toBeNull();
  expect(preview.queryByRole('table', { name: '符合条件的配方明细' })).toBeNull();

  fireEvent.click(preview.getByRole('button', { name: '重置筛选' }));
  await waitFor(() => expectReadings('6 组', '84.8 分'));
  expect(reportedEvent()).toEqual({ type: 'click', nodeId: 'brew-reset', eventId: 'reset_brew_filters' });
  expect(screen.getByTestId('event-count').textContent).toBe('5');
  expect(preview.getByRole('slider', { name: '冲煮水温上限' }).getAttribute('aria-valuenow')).toBe('96');
  expect(preview.getByRole('spinbutton', { name: '单杯预算上限' }).getAttribute('aria-valuenow')).toBe('7');
  expect(preview.getByRole('button', { name: '移除耶加雪菲' })).toBeDefined();
  expect(preview.getByRole('combobox', { name: '用时上限' }).textContent).toBe('3 分钟');

  chooseSample('食谱配方');
  expect(disposeEngine).toHaveBeenCalledTimes(1);
  expect(within(screen.getByTestId('tree-preview')).getByRole('heading', { name: '松饼食谱' })).toBeDefined();
  expect(screen.queryByTestId('latest-event')).toBeNull();
}, 30000);

it('保留运行失败前的预览，并在应用有效程序后关闭旧引擎', async () => {
  render(<Playground />);
  chooseSample('手冲实验筛选');
  fireEvent.click(screen.getByLabelText('打开检查器', { selector: 'button' }));
  const editor = screen.getByLabelText<HTMLTextAreaElement>('程序快照 JSON', { selector: 'textarea' });
  const source = JSON.parse(editor.value);
  const preview = within(await screen.findByTestId('tree-preview', {}, { timeout: 10000 }));
  const actions = within(screen.getByLabelText('检查器'));
  const reset = preview.getByRole('button', { name: '重置筛选' });

  fireEvent.change(editor, { target: { value: JSON.stringify({ ...source, source: 'return {};' }) } });
  fireEvent.click(actions.getByRole('button', { name: '应用到预览' }));
  const diagnostic = await actions.findByRole('alert');
  expect(diagnostic.textContent).toContain('程序快照无法应用');
  expect(preview.getByRole('button', { name: '重置筛选' })).toBe(reset);
  expectReadings('6 组', '84.8 分');
  expect(disposeEngine).toHaveBeenCalledTimes(1);

  const modified = JSON.stringify(source).replace('重置筛选', '恢复初始筛选');
  fireEvent.change(editor, { target: { value: modified } });
  fireEvent.click(actions.getByRole('button', { name: '应用到预览' }));
  expect(await preview.findByRole('button', { name: '恢复初始筛选' })).toBeDefined();
  expect(actions.queryByRole('alert')).toBeNull();
  expectReadings('6 组', '84.8 分');
  expect(disposeEngine).toHaveBeenCalledTimes(2);
}, 30000);
