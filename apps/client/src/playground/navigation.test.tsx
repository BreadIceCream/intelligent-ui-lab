// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Playground } from './Playground';

vi.mock('../runtime/ReplayPage', () => ({ ReplayPage: () => <main>运行时回放测试</main> }));
vi.mock('../model/ModelPage', () => ({ ModelPage: () => (
  <main><h1>模型实验</h1><textarea aria-label="问题" defaultValue="离线模拟问题" /></main>
) }));

const { openSettings } = vi.hoisted(() => ({ openSettings: vi.fn() }));
vi.mock('../settings/context', () => ({ useSettings: () => ({ openSettings }) }));

function navigate(hash: string) {
  window.history.replaceState(null, '', hash);
  fireEvent(window, new HashChangeEvent('hashchange'));
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  openSettings.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('可按 runtime 搜索，进入回放后返回仍保留组件草稿和主题', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState(null, '', '/#components');
  render(<Playground />);
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '打开组件目录' }));
  const toolbar = within(screen.getByRole('banner'));
  const directory = within(screen.getByLabelText('组件目录'));
  expect(toolbar.queryByRole('button', { name: '切换深色主题' })).toBeNull();
  fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: '切换深色主题' }));
  fireEvent.click(toolbar.getByRole('button', { name: '打开检查器' }));
  fireEvent.change(screen.getByRole('textbox', { name: '节点树 JSON' }), { target: { value: '{"draft":' } });
  fireEvent.change(screen.getByRole('searchbox', { name: '查找组件' }), { target: { value: 'runtime' } });
  expect(directory.getByRole('link', { name: '程序回放' }).getAttribute('href')).toBe('#runtime');
  navigate('#runtime');
  expect((await screen.findByRole('main')).textContent).toBe('运行时回放测试');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.queryByRole('link', { name: '返回组件库' })).toBeNull();
  expect(screen.getByRole('navigation', { name: '组件目录' })).toBe(document.querySelector('.catalog__navigation'));
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('runtime');
  navigate('#components');
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '节点树 JSON' }).value).toBe('{"draft":');
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it('根路径和模型深链复用回答，展开目录可从固定的设置入口操作', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<Playground />);
  await act(async () => { await vi.dynamicImportSettled(); });
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  fireEvent.change(field, { target: { value: '保留这个离线草稿' } });
  const open = screen.getByRole('button', { name: '打开组件目录' });
  expect(screen.queryByRole('navigation', { name: '组件目录' })).toBeNull();

  fireEvent.click(open);
  const navigation = screen.getByRole('navigation', { name: '组件目录' });
  const links = within(navigation).getAllByRole('link');
  expect(links[0].textContent).toBe('模型实验');
  expect(links[0].getAttribute('aria-current')).toBe('page');
  expect(document.activeElement).toBe(links[0]);
  const settings = screen.getByRole('button', { name: '设置' });
  expect(navigation.contains(settings)).toBe(false);
  fireEvent.click(settings);
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(settings);

  fireEvent.keyDown(settings, { key: 'Escape' });
  expect(document.activeElement).toBe(open);
  expect(screen.queryByRole('navigation', { name: '组件目录' })).toBeNull();
  navigate('#model');
  expect(screen.getByRole('textbox', { name: '问题' })).toBe(field);
  expect(field.value).toBe('保留这个离线草稿');
});

it('窄屏组件目录作为抽屉打开，关闭时恢复焦点和预览交互', () => {
  window.history.replaceState(null, '', '/#components');
  vi.stubGlobal('matchMedia', (media: string) => Object.assign(new EventTarget(), {
    media,
    matches: media === '(width < 48rem)',
  }));
  render(<Playground />);
  const toggle = screen.getByRole('button', { name: '打开组件目录' });
  const slider = screen.getByRole<HTMLInputElement>('slider', { name: '份数' });
  fireEvent.change(slider, { target: { value: '6' } });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('main').hasAttribute('inert')).toBe(true);
  const selected = within(screen.getByRole('navigation', { name: '组件目录' })).getByRole('button', { name: '食谱配方' });
  expect(document.activeElement).toBe(selected);
  fireEvent.keyDown(selected, { key: 'Escape' });
  expect(document.activeElement).toBe(toggle);
  expect(screen.getByRole('main').hasAttribute('inert')).toBe(false);
  expect(screen.getByRole('slider', { name: '份数' })).toBe(slider);
  expect(slider.value).toBe('6');
});
