// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from './index';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const drinks = ['咖啡', '热茶', '果汁'];

function setup(motion?: 'anchored') {
  const onChange = vi.fn();
  function Example() {
    const [value, setValue] = useState('热茶');
    return (
      <>
        <Select label="饮品" value={value} options={drinks} motion={motion} onChange={option => {
          onChange(option);
          setValue(option);
        }} />
        <button type="button">外部按钮</button>
      </>
    );
  }

  const view = render(<Example />);
  const trigger = screen.getByRole('combobox', { name: '饮品' });
  return { ...view, trigger, onChange };
}

describe('Select', () => {
  it('将临时高亮和已选状态分开，并只提交一次变化', () => {
    const { trigger, onChange } = setup();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);

    const list = screen.getByRole('listbox', { name: '饮品' });
    const selected = within(list).getByRole('option', { name: '热茶', selected: true });
    const next = within(list).getByRole('option', { name: '果汁', selected: false });
    expect(trigger.getAttribute('aria-controls')).toBe(list.id);
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selected.id);
    expect(selected.querySelector('svg')).toBeTruthy();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(next.id);
    expect(selected.getAttribute('aria-selected')).toBe('true');
    expect(next.getAttribute('aria-selected')).toBe('false');
    expect(trigger.textContent).toBe('热茶');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: 'Enter' });

    expect(onChange.mock.calls).toEqual([['果汁']]);
    expect(trigger.textContent).toBe('果汁');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: '果汁', selected: true }));
    expect(onChange.mock.calls).toEqual([['果汁']]);
  });

  it.each(['Escape', 'outside', 'blur', 'trigger'] as const)('通过 %s 取消且不改值', action => {
    const { trigger, onChange } = setup();
    const outside = screen.getByRole('button', { name: '外部按钮' });
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Home' });

    if (action === 'Escape') fireEvent.keyDown(trigger, { key: action });
    if (action === 'outside') fireEvent.pointerDown(outside);
    if (action === 'blur') act(() => outside.focus());
    if (action === 'trigger') fireEvent.click(trigger);

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger.textContent).toBe('热茶');
    expect(onChange).not.toHaveBeenCalled();
    if (action === 'Escape') expect(document.activeElement).toBe(trigger);
    if (action === 'blur') expect(document.activeElement).toBe(outside);
  });

  it('支持端点、Space 和 Tab，保留浏览器原有 Tab 导航', () => {
    const { trigger, onChange } = setup();
    fireEvent.keyDown(trigger, { key: 'End' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: '果汁' }).id);
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: ' ' });

    expect(onChange.mock.calls).toEqual([['果汁']]);
    fireEvent.keyDown(trigger, { key: 'Home' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(fireEvent.keyDown(trigger, { key: 'Tab' })).toBe(true);
    expect(onChange.mock.calls).toEqual([['果汁'], ['咖啡']]);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('从收起状态匹配可打印字符，并循环浏览相同前缀', () => {
    render(<Select label="水果" value="Banana" options={['Apple', 'Apricot', 'Banana']} onChange={vi.fn()} />);
    const trigger = screen.getByRole('combobox', { name: '水果' });
    fireEvent.keyDown(trigger, { key: 'a' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Apple' }).id);
    fireEvent.keyDown(trigger, { key: 'a' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Apricot' }).id);
    expect(trigger.textContent).toBe('Banana');
  });

  it('以标签搜索并显示记录型选项，只提交对应值', () => {
    const onChange = vi.fn();
    render(<Select label="配速" value="30" options={[
      { label: '30 分钟', value: '30' }, { label: '快速 15 分钟', value: '15' },
    ]} onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: '配速' });
    expect(trigger.textContent).toBe('30 分钟');
    fireEvent.keyDown(trigger, { key: '快' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: '快速 15 分钟' }).id);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([['15']]);
  });

  it('以指针确认字符串，卸载时清理浮层', () => {
    const { trigger, onChange, unmount } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: '咖啡' }));
    expect(onChange.mock.calls).toEqual([['咖啡']]);
    expect(trigger.textContent).toBe('咖啡');
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeTruthy();
    unmount();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it.each([undefined, 'anchored'] as const)('靠近视口底部和右侧时翻转并限制菜单位置（%s）', motion => {
    const { trigger } = setup(motion);
    const triggerTop = window.innerHeight - 44;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(window.innerWidth - 100, triggerTop, 100, 32),
    );
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(550);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(398);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);

    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    expect(list.dataset.side).toBe('top');
    expect(list.style.width).toBe('100px');
    expect(list.style.left).toBe(`${window.innerWidth - 108}px`);
    expect(list.style.top).toBe(`${triggerTop - 404}px`);
    expect(list.style.maxHeight).toBe('400px');
    expect(list.style.getPropertyValue('--iui-select-origin-x')).toBe(motion ? '58px' : '');
  });

  it('锚定菜单关闭时立即停止交互，快速重开复用浮层，退场完成卸载', async () => {
    const { trigger, onChange } = setup('anchored');
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    const coffee = within(list).getByRole('option', { name: '咖啡' });
    const removeListener = vi.spyOn(document, 'removeEventListener');
    let finishFirstExit!: () => void;
    let finishSecondExit!: () => void;
    const firstExit = new Promise<void>(resolve => { finishFirstExit = resolve; });
    const secondExit = new Promise<void>(resolve => { finishSecondExit = resolve; });
    Object.defineProperty(list, 'getAnimations', {
      value: vi.fn()
        .mockReturnValueOnce([{ transitionProperty: 'opacity', finished: firstExit }])
        .mockReturnValueOnce([{ transitionProperty: 'opacity', finished: secondExit }]),
    });
    expect(list.getAttribute('data-open')).toBe('true');

    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-activedescendant')).toBeNull();
    expect(list.hasAttribute('inert')).toBe(true);
    expect(list.getAttribute('data-open')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(removeListener).toHaveBeenCalledWith('pointerdown', expect.any(Function), true);
    expect(document.body.contains(list)).toBe(true);
    fireEvent.click(coffee);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    fireEvent.keyDown(trigger, { key: 'Home' });
    expect(screen.getByRole('listbox')).toBe(list);
    expect(list.hasAttribute('inert')).toBe(false);
    expect(trigger.getAttribute('aria-activedescendant')).toBe(coffee.id);
    await act(async () => finishFirstExit());
    expect(screen.getByRole('listbox')).toBe(list);

    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([['咖啡']]);
    expect(document.activeElement).toBe(trigger);
    expect(document.body.contains(list)).toBe(true);
    await act(async () => finishSecondExit());
    expect(document.body.contains(list)).toBe(false);
  });

  it('从未打开的锚定菜单在重渲染及禁用时不挂载浮层', () => {
    const control = { label: '饮品', value: '热茶', options: drinks, onChange: vi.fn(), motion: 'anchored' } as const;
    const { rerender } = render(<Select {...control} />);
    expect(document.querySelector('.iui-select-menu')).toBeNull();
    rerender(<Select {...control} disabled />);
    expect(document.querySelector('.iui-select-menu')).toBeNull();
    rerender(<Select {...control} value="果汁" />);
    expect(document.querySelector('.iui-select-menu')).toBeNull();
  });

  it.each([undefined, () => []])('没有退场过渡时锚定菜单即时卸载', getAnimations => {
    const { trigger } = setup('anchored');
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    Object.defineProperty(list, 'getAnimations', { value: getAnimations });
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(document.body.contains(list)).toBe(false);
  });

  it('禁用时关闭菜单并阻止指针和键盘交互', () => {
    const onChange = vi.fn();
    const control = { label: '饮品', value: '热茶', options: drinks, onChange };
    const { rerender } = render(<Select {...control} />);
    const trigger = screen.getByRole<HTMLButtonElement>('combobox', { name: '饮品' });
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeTruthy();
    rerender(<Select {...control} disabled />);
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    rerender(<Select {...control} />);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
