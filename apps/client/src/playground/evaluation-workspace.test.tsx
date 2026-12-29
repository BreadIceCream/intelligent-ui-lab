// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ExecutionEngine } from '@iui/runtime';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Playground } from './Playground';

vi.mock('../runtime-engine', async () => {
  const { RuntimeController } = await import('@iui/runtime');
  const { createQuickJSEngine } = await import('../../../../packages/runtime/src/quickjs');

  class WorkerEngine implements ExecutionEngine {
    private readonly engine = createQuickJSEngine();

    async evaluate(...args: Parameters<ExecutionEngine['evaluate']>) {
      return (await this.engine).evaluate(...args);
    }

    dispose() {
      void this.engine.then(engine => engine.dispose());
    }
  }

  return { RuntimeController, WorkerEngine };
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

function openInspector() {
  fireEvent.click(screen.getByRole('button', { name: '打开检查器' }));
}

function editor(name: string) {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name });
}

async function taskSlider() {
  return within(screen.getByRole('main')).findByRole<HTMLInputElement>('slider', { name: '测试任务数量' }, { timeout: 10000 });
}

it('实验评估深链使用组合工作区的检查器，保持运行中的读数', async () => {
  window.history.replaceState(null, '', '/#lab');
  render(<StrictMode><Playground /></StrictMode>);

  const slider = await taskSlider();
  const lab = screen.getByRole('main');
  expect(lab.classList.contains('visual-lab')).toBe(true);
  expect(within(screen.getByRole('banner')).getByText('组合示例')).toBeDefined();
  expect(screen.getByRole('heading', { name: '实验评估' })).toBeDefined();
  expect(within(lab).getByRole('heading', { name: 'Agent Evaluation Lab' })).toBeDefined();

  fireEvent.change(slider, { target: { value: '110' } });
  await within(lab).findByText('$18.48');

  openInspector();
  expect(JSON.parse(editor('程序快照 JSON').value).answerId).toBe('evaluation');
  expect(JSON.parse(screen.getByTestId('latest-event').textContent ?? '{}')).toMatchObject({ type: 'change', value: 110 });
  fireEvent.click(screen.getByRole('button', { name: '收起检查器' }));
  expect(await taskSlider()).toBe(slider);
  expect(slider.value).toBe('110');

  expect(within(lab).queryByText('查看示例源码', { exact: true })).toBeNull();
}, 30000);

it('目录链接和浏览器往返共享检查器开关，分别保留草稿', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState(null, '', '/#components');
  render(<Playground />);

  openInspector();
  const componentDraft = '{"component draft":';
  fireEvent.change(editor('节点树 JSON'), { target: { value: componentDraft } });
  fireEvent.click(screen.getByRole('button', { name: '打开组件目录' }));
  const link = screen.getByRole('link', { name: '实验评估' });
  expect(link.getAttribute('href')).toBe('#lab');
  fireEvent.click(link);
  await taskSlider();
  expect(window.location.hash).toBe('#lab');
  expect(link.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('button', { name: '收起检查器' }).getAttribute('aria-expanded')).toBe('true');
  const labDraft = '{"evaluation draft":';
  fireEvent.change(editor('程序快照 JSON'), { target: { value: labDraft } });

  act(() => { window.history.back(); });
  await waitFor(() => expect(editor('节点树 JSON').value).toBe(componentDraft));
  expect(screen.queryByRole('slider', { name: '测试任务数量' })).toBeNull();
  act(() => { window.history.forward(); });
  await waitFor(() => expect(editor('程序快照 JSON').value).toBe(labDraft));
  expect(window.location.hash).toBe('#lab');
  fireEvent.click(screen.getByRole('button', { name: '收起检查器' }));
  act(() => { window.history.back(); });
  await waitFor(() => expect(window.location.hash).toBe('#components'));
  await waitFor(() => expect(screen.getByRole('button', { name: '打开检查器' }).getAttribute('aria-expanded')).toBe('false'));
  openInspector();
  expect(editor('节点树 JSON').value).toBe(componentDraft);
}, 30000);

it('从组合目录打开咖啡节并保留检查器、独立运行状态和返回路径', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState(null, '', '/#lab');
  render(<Playground />);
  await taskSlider();
  openInspector();
  fireEvent.click(screen.getByRole('button', { name: '打开组件目录' }));
  const link = screen.getByRole('link', { name: '山野咖啡节运营工作台' });
  expect(link.getAttribute('href')).toBe('#coffee-festival');
  fireEvent.click(link);

  const slider = await screen.findByRole<HTMLInputElement>('slider', { name: '报名人数' }, { timeout: 10000 });
  const preview = within(screen.getByTestId('tree-preview'));
  expect(slider.value).toBe('68');
  expect(link.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('button', { name: '收起检查器' }).getAttribute('aria-expanded')).toBe('true');
  expect(JSON.parse(editor('程序快照 JSON').value).answerId).toBe('coffee-festival');
  fireEvent.click(preview.getByRole('button', { name: '增加 5 位报名' }));
  expect((await preview.findByText('2,774', { exact: true })).textContent).toBe('2,774 元');
  expect(slider.value).toBe('73');
  expect(JSON.parse(screen.getByTestId('latest-event').textContent ?? '{}')).toMatchObject({ type: 'click' });

  act(() => { window.history.back(); });
  expect((await taskSlider()).value).toBe('100');
  act(() => { window.history.forward(); });
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>('slider', { name: '报名人数' }).value).toBe('73'));
  expect(JSON.parse(editor('程序快照 JSON').value).answerId).toBe('coffee-festival');
}, 30000);
