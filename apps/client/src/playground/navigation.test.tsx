// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Playground } from './Playground';

vi.mock('../runtime/ReplayPage', () => ({ ReplayPage: () => <main>运行时回放测试</main> }));

function navigate(hash: string) {
  window.history.replaceState(null, '', hash);
  fireEvent(window, new HashChangeEvent('hashchange'));
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

it('可按 runtime 搜索，进入回放后返回仍保留组件草稿和主题', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<Playground />);
  const toolbar = within(screen.getByRole('banner'));
  const directory = within(screen.getByLabelText('组件目录'));
  fireEvent.click(toolbar.getByRole('button', { name: '切换深色主题' }));
  fireEvent.click(toolbar.getByRole('button', { name: '打开检查器' }));
  fireEvent.change(screen.getByRole('textbox', { name: '节点树 JSON' }), { target: { value: '{"draft":' } });
  fireEvent.change(screen.getByRole('searchbox', { name: '查找组件' }), { target: { value: 'runtime' } });
  expect(directory.getByRole('link', { name: '程序回放' }).getAttribute('href')).toBe('#runtime');
  navigate('#runtime');
  expect((await screen.findByRole('main')).textContent).toBe('运行时回放测试');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('link', { name: '返回组件库' }).getAttribute('href')).toBe('#components');
  navigate('#components');
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '节点树 JSON' }).value).toBe('{"draft":');
  expect(document.documentElement.dataset.theme).toBe('dark');
});
