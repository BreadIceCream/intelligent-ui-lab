// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelSource, sourceLineRanges } from './ModelSource';

function source(text: string, options: Partial<ComponentProps<typeof ModelSource>> = {}) {
  return <ModelSource text={text} lines={sourceLineRanges(text)} visible running={false} selected={null}
    recovery={null} version={0} view="raw" onViewChange={() => {}} onLocateRepair={() => {}} {...options} />;
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

it('首次打开终态保留开头，隐藏期间无需测量或重建原文', () => {
  const original = '第一行\r\n\t随后是很长的一行'.repeat(20);
  const { rerender } = render(source(original, { visible: false }));
  const raw = screen.getByTestId('model-raw');
  const readHeight = vi.fn(() => 400);
  Object.defineProperty(raw, 'scrollHeight', { get: readHeight });

  rerender(source(original + '\n末尾', { visible: false }));
  expect(readHeight).not.toHaveBeenCalled();
  rerender(source(original + '\n末尾'));
  expect(screen.getByTestId('model-raw')).toBe(raw);
  expect(readHeight).toHaveBeenCalledTimes(1);
  expect(raw.scrollTop).toBe(0);
  expect(raw.textContent).toBe(original + '\n末尾');
  expect(screen.queryByRole('tablist')).toBeNull();
});

it('追随新文本和最后一批输出，存在选区时保护阅读位置', () => {
  const original = '原文 😀\r\n\t第二行';
  const { rerender } = render(source(original, { running: true }));
  const raw = screen.getByTestId('model-raw');
  const readHeight = vi.fn(() => 480);
  Object.defineProperties(raw, { scrollHeight: { get: readHeight }, clientHeight: { value: 200 } });
  rerender(source(original + '。', { running: true }));
  expect(raw.scrollTop).toBe(280);

  const text = raw.querySelector('code')!.firstChild!;
  const selection = window.getSelection()!;
  selection.setBaseAndExtent(text, 0, text, 2);
  readHeight.mockReturnValue(540).mockClear();
  rerender(source(original + '。\n<不解析的文本>', { running: true }));
  expect(selection.toString()).toBe('原文');
  expect(raw.scrollTop).toBe(280);
  expect(readHeight).not.toHaveBeenCalled();
  selection.removeAllRanges();
  rerender(source(original + '。\n<不解析的文本>\n最后一批'));
  expect(raw.scrollTop).toBe(340);
  expect(raw.querySelector('不解析的文本')).toBeNull();
});

it('折行不改动源码，定位 UTF-16 低代理码元时标记完整字符', () => {
  const original = '甲😀乙\r\n\t' + 'x'.repeat(200);
  const { rerender } = render(source(original));
  const raw = screen.getByTestId('model-raw');
  const fold = screen.getByRole('button', { name: '长行折行' });
  expect(fold.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(fold);
  expect(fold.getAttribute('aria-pressed')).toBe('false');
  expect(raw.getAttribute('data-wrap')).toBe('false');
  expect(raw.textContent).toBe(original);

  rerender(source(original, { selected: { line: 1, column: 3 } }));
  expect(raw.textContent).toBe(original);
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('😀');
  expect(document.activeElement).toBe(raw);
});

it('按原文区间呈现语法修正与状态名补全，定位保持原始坐标', () => {
  const before = '备注\n分钟"';
  const locate = vi.fn();
  render(source(before, {
    version: 4, view: 'repairs', onLocateRepair: locate,
    recovery: {
      effectiveText: '备注: notes\n分钟`',
      repairs: [
        { method: 'model', code: 'model.reference', start: 0, end: 2, replacement: '备注: notes', line: 1, column: 1 },
        { method: 'local', code: 'syntax.template-delimiter', start: 5, end: 6, replacement: '`', line: 2, column: 3 },
      ],
    },
  }));
  expect(screen.getByText('用已声明的状态补全字段值')).toBeTruthy();
  expect(screen.getByText('更正模板字符串的结束引号')).toBeTruthy();
  expect(screen.getByText('备注: notes')).toBeTruthy();
  expect(screen.getByTestId('model-raw').textContent).toBe(before);
  expect(screen.getByTestId('model-effective-source').textContent).toBe('备注: notes\n分钟`');
  const links = screen.getAllByRole('button', { name: /定位到/u });
  fireEvent.click(links[1]);
  expect(locate).toHaveBeenCalledWith({ line: 2, column: 3 });
});
