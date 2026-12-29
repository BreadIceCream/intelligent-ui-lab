// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { sourceLineRanges, type SourceLocation } from '../stream/source-location';
import { ModelSource, type ModelSourceView } from './ModelSource';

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
  expect(fold.getAttribute('aria-pressed')).toBe('false');
  expect(raw.getAttribute('data-wrap')).toBe('false');
  expect(raw.textContent).toBe(original);
  fireEvent.click(fold);
  expect(fold.getAttribute('aria-pressed')).toBe('true');
  expect(raw.getAttribute('data-wrap')).toBe('true');
  expect(raw.textContent).toBe(original);
  fireEvent.click(fold);
  expect(fold.getAttribute('aria-pressed')).toBe('false');
  expect(raw.getAttribute('data-wrap')).toBe('false');
  expect(raw.textContent).toBe(original);

  rerender(source(original, { selected: { line: 1, column: 3 } }));
  expect(raw.textContent).toBe(original);
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('😀');
  expect(document.activeElement).toBe(raw);
});

it('原文与有效源码各自保留折行选择，切回原文不修改文本', () => {
  const before = '<Text content="示例" size="large"/>';
  const effectiveText = before.replace('large', 'lg');
  const start = before.indexOf('large');
  const recovery = { effectiveText, repairs: [
    { method: 'local' as const, code: 'visual.alias' as const, start, end: start + 5, replacement: 'lg', line: 1, column: start + 1 },
  ] };
  const { rerender } = render(source(before, { recovery }));
  const raw = screen.getByTestId('model-raw');
  const effective = screen.getByTestId('model-effective-source');
  expect(raw.getAttribute('data-wrap')).toBe('false');
  rerender(source(before, { recovery, view: 'effective' }));
  const toggle = screen.getByRole('button', { name: '长行折行' });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(effective.getAttribute('data-wrap')).toBe('true');
  fireEvent.click(toggle);
  rerender(source(before, { recovery, view: 'raw' }));
  fireEvent.click(toggle);
  expect(raw.getAttribute('data-wrap')).toBe('true');
  expect(effective.getAttribute('data-wrap')).toBe('false');
  expect(raw.textContent).toBe(before);
  expect(effective.textContent).toBe(effectiveText);
});

it('按原文区间呈现语法修正与引用补全，定位保持原始坐标', () => {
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
  expect(screen.getByText('用已声明的数据补全引用')).toBeTruthy();
  expect(screen.getByText('更正模板字符串的结束引号')).toBeTruthy();
  expect(screen.getByText('备注: notes')).toBeTruthy();
  expect(screen.getByTestId('model-raw').textContent).toBe(before);
  expect(screen.getByTestId('model-effective-source').textContent).toBe('备注: notes\n分钟`');
  const links = screen.getAllByRole('button', { name: /定位到/u });
  fireEvent.click(links[1]);
  expect(locate).toHaveBeenCalledWith({ line: 2, column: 3 });
});

it('标明单选名称关联并展示实际的选项替换', () => {
  const before = '["开","关"]';
  const replacement = '[{"label":"开","value":"on"},{"label":"关","value":"关"}]';
  render(source(before, { view: 'repairs', recovery: {
    effectiveText: replacement,
    repairs: [{ method: 'model', code: 'model.option', start: 0, end: before.length,
      replacement, line: 1, column: 1 }],
  } }));
  const record = screen.getByTestId('model-repair-entry');
  expect(record.textContent).toContain('关联选项名称与原有标识');
  expect(record.textContent).toContain(replacement);
});

it('用局部字段修复标记实际应用的属性片段', () => {
  const before = '{开关, enabled}';
  render(source(before, { view: 'repairs', recovery: {
    effectiveText: '{开关: enabled}',
    repairs: [{ method: 'model', code: 'model.properties', start: 1, end: before.length - 1,
      replacement: '开关: enabled', line: 1, column: 2 }],
  } }));
  const record = screen.getByTestId('model-repair-entry');
  expect(record.textContent).toContain('局部字段修复');
  expect(record.textContent).toContain('开关: enabled');
});

it('一项界面修复显示附带声明和主替换，并分别定位原文', () => {
  const before = '场景 😀\r\n@@jsx\r\n<Slider value={20} />\r\n@@end\r\n';
  const original = '<Slider value={20} />';
  const replacement = '<Slider value={amount} onChange={setAmount} />';
  const setup = { at: before.indexOf('@@jsx'), text: '@@js\r\nconst [amount, setAmount] = useState(20);\r\n@@end\r\n' };
  const start = before.indexOf(original);
  const effectiveText = before.slice(0, setup.at) + setup.text + before.slice(setup.at).replace(original, replacement);
  const recovery = { effectiveText, repairs: [{ method: 'model' as const, code: 'model.jsx', start, end: start + original.length,
    line: 3, column: 1, replacement, setup }] };
  function Compare() {
    const [view, setView] = useState<ModelSourceView>('repairs');
    const [selected, setSelected] = useState<SourceLocation | null>(null);
    return source(before, { view, selected, recovery, onViewChange: setView, onLocateRepair: position => {
      setSelected(position);
      setView('raw');
    } });
  }

  render(<Compare />);
  expect(screen.getByText('V0 · 已应用 1 项修复')).toBeDefined();
  const entry = within(screen.getByTestId('model-repair-entry'));
  expect(entry.getByText('局部界面修复')).toBeDefined();
  expect(entry.getByText('附带声明').closest('div')?.querySelector('code')?.textContent).toBe(setup.text);
  expect(entry.getByText(replacement).textContent).toBe(replacement);
  fireEvent.click(entry.getByRole('button', { name: '定位到附带声明插入点，第 2 行第 1 列' }));
  const raw = screen.getByTestId('model-raw');
  expect(document.activeElement).toBe(raw);
  expect(raw.querySelector('.model-raw-highlight')?.getAttribute('data-line')).toBe('2');
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('@');
  fireEvent.click(screen.getByRole('tab', { name: '修复记录' }));
  fireEvent.click(entry.getByRole('button', { name: '定位到第 3 行第 1 列' }));
  expect(raw.querySelector('.model-raw-highlight')?.getAttribute('data-line')).toBe('3');
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('<');
  expect(raw.textContent).toBe(before);
  fireEvent.click(screen.getByRole('tab', { name: '有效源码' }));
  expect(screen.getByTestId('model-effective-source').textContent).toBe(effectiveText);
});
