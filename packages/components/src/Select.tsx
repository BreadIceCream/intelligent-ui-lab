import { choiceOptions, type ChoiceOption, type UINode } from '@iui/protocol';
import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ControlDescription, useControlDescription } from './control-description';
import { useLayerContainer } from './layer-container';
import './select.css';

type Options = readonly string[] | readonly ChoiceOption[];
type SelectProps = Pick<Extract<UINode, { type: 'Select' }>['props'], 'size' | 'description' | 'radius'> & {
  label: string;
  value: string;
  disabled?: boolean;
  motion?: 'anchored';
  onChange: (value: string) => void;
} & (
  | { options: Options; groups?: never }
  | { groups: readonly { label: string; options: Options }[]; options?: never }
);

function positionMenu(trigger: HTMLButtonElement, menu: HTMLDivElement, window: Window) {
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? (window.document.documentElement.clientWidth || window.innerWidth);
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const rootFontSize = Number.parseFloat(window.getComputedStyle(window.document.documentElement).fontSize) || 16;
  const inset = rootFontSize / 2;
  const offset = rootFontSize / 4;
  const rect = trigger.getBoundingClientRect();
  if (rect.bottom < viewportTop || rect.top > viewportBottom) return false;

  // 工具栏内触发器可能很窄，弹层仍要给完整的选项留出空间。
  const minRem = Number(window.getComputedStyle(trigger).getPropertyValue('--iui-menu-min-rem')) || 0;
  const width = Math.min(Math.max(rect.width, minRem * rootFontSize), Math.max(0, viewportWidth - 2 * inset));
  const alignRight = window.getComputedStyle(trigger).direction === 'rtl';
  const alignedLeft = alignRight ? rect.right - width : rect.left;
  const safeLeft = viewportLeft + inset;
  const safeRight = viewportLeft + viewportWidth - inset;
  const left = Math.max(safeLeft, Math.min(alignedLeft, safeRight - width));
  menu.dir = alignRight ? 'rtl' : 'ltr';
  menu.style.width = `${width}px`;
  menu.style.left = `${left}px`;
  if (menu.dataset.motion === 'anchored') {
    const anchor = Math.max(0, Math.min(rect.left + rect.width / 2 - left, width));
    menu.style.setProperty('--iui-select-origin-x', `${anchor}px`);
  }

  const belowStart = Math.max(viewportTop + inset, rect.bottom + offset);
  const aboveEnd = Math.min(viewportBottom - inset, rect.top - offset);
  const below = Math.max(0, viewportBottom - inset - belowStart);
  const above = Math.max(0, aboveEnd - viewportTop - inset);
  const maxHeight = 25 * rootFontSize;
  const borderHeight = menu.offsetHeight - menu.clientHeight;
  const naturalHeight = Math.min(maxHeight, menu.scrollHeight + borderHeight);
  const opensUp = below < naturalHeight && above > below;
  menu.style.maxHeight = `${Math.min(maxHeight, opensUp ? above : below)}px`;
  menu.style.top = `${opensUp ? aboveEnd - menu.offsetHeight : belowStart}px`;
  menu.dataset.side = opensUp ? 'top' : 'bottom';
  return true;
}

export function Select({ label, value, options, groups, size, disabled, description, radius, motion, onChange }: SelectProps) {
  // 所有键盘操作和事件共用连续的选项索引，组名只参与展示。
  const { choices, sections } = useMemo(() => {
    if (!groups) return { choices: choiceOptions(options) };
    const choices: ChoiceOption[] = [];
    const sections = groups.map(group => {
      const start = choices.length;
      choices.push(...choiceOptions(group.options));
      return { label: group.label, start, end: choices.length };
    });
    return { choices, sections };
  }, [options, groups]);
  const { id, descriptionId } = useControlDescription(description);
  const listId = `${id}-listbox`;
  const labelId = `${id}-label`;
  const { container, attachTrigger } = useLayerContainer();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bindTrigger = useCallback((trigger: HTMLButtonElement | null) => {
    triggerRef.current = trigger;
    attachTrigger(trigger);
  }, [attachTrigger]);
  const menuRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [retainMenu, setRetainMenu] = useState(false);
  const scrollActive = useRef(true);
  const search = useRef({ letters: '', time: 0 });
  const activeIndex = choices.findIndex(option => option.value === active);
  const selectedLabel = choices.find(option => option.value === value)?.label ?? value;
  const open = !disabled && activeIndex >= 0;

  function close() {
    search.current = { letters: '', time: 0 };
    setActive(null);
  }

  function highlight(option: string, fromPointer = false) {
    scrollActive.current = !fromPointer;
    setActive(option);
  }

  function commit(option: string, restoreFocus = true) {
    if (!open) return;
    close();
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
    if (option !== value) onChange(option);
  }

  useEffect(() => {
    if (disabled || (active !== null && activeIndex < 0)) close();
  }, [active, activeIndex, disabled]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    const owner = trigger?.ownerDocument;
    const window = owner?.defaultView;
    if (!open || !trigger || !menu || !owner || !window) return;

    const place = (event?: Event) => {
      if (event?.target === menu) return;
      if (!positionMenu(trigger, menu, window)) {
        delete menu.dataset.side;
        close();
      }
    };
    const dismissOutside = (event: Event) => {
      const target = event.target as Node;
      if (!trigger.contains(target) && !menu.contains(target)) close();
    };
    const viewport = window.visualViewport;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => place());
    place();
    observer?.observe(trigger);
    observer?.observe(menu);
    owner.addEventListener('pointerdown', dismissOutside, true);
    owner.addEventListener('click', dismissOutside, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('blur', close);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);

    return () => {
      observer?.disconnect();
      owner.removeEventListener('pointerdown', dismissOutside, true);
      owner.removeEventListener('click', dismissOutside, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', close);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open, motion]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const option = menu?.querySelector<HTMLElement>('[data-highlighted]');
    if (!open || !menu || !option || !scrollActive.current) return;
    const listRect = menu.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    const heading = option.previousElementSibling;
    const top = heading?.classList.contains('iui-select-group-title') ?
      heading.getBoundingClientRect().top : optionRect.top;
    // 动效期间的视口距离需要换算回布局坐标，才能滚到完整的选项。
    const layoutHeight = menu.offsetHeight;
    const scale = motion && layoutHeight && listRect.height ? listRect.height / layoutHeight : 1;
    if (top < listRect.top) menu.scrollTop += (top - listRect.top) / scale;
    else if (optionRect.bottom > listRect.bottom) menu.scrollTop += (optionRect.bottom - listRect.bottom) / scale;
  }, [open, activeIndex, motion]);

  useLayoutEffect(() => {
    if (open || !motion) {
      const retain = open && motion === 'anchored';
      if (retain !== retainMenu) setRetainMenu(retain);
      return;
    }
    if (!retainMenu) return;

    const menu = menuRef.current;
    // 收起即停止交互，只为浏览器正在播放的退场过渡暂留浮层。
    const transitions = menu?.dataset.side ? menu.getAnimations?.().filter(animation =>
      'transitionProperty' in animation &&
      (animation.transitionProperty === 'opacity' || animation.transitionProperty === 'transform' ||
        animation.transitionProperty === 'display'),
    ) : undefined;
    if (!transitions?.length) {
      setRetainMenu(false);
      return;
    }

    let interrupted = false;
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (!interrupted) setRetainMenu(false);
    });
    return () => { interrupted = true; };
  }, [open, motion, retainMenu]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    switch (key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) highlight(value);
        else if (!event.altKey) highlight(choices[Math.min(activeIndex + 1, choices.length - 1)].value);
        return;
      case 'ArrowUp':
        if (event.altKey && !open) return;
        event.preventDefault();
        if (event.altKey && active !== null) commit(active);
        else highlight(choices[Math.max(activeIndex - 1, 0)]?.value ?? value);
        return;
      case 'Home':
      case 'End':
        event.preventDefault();
        highlight((key === 'Home' ? choices[0] : choices.at(-1))?.value ?? value);
        return;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (event.repeat) return;
        if (open && active !== null) commit(active);
        else highlight(value);
        return;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        return;
      case 'Tab':
        if (open && active !== null) commit(active, false);
        return;
      default: {
        if (event.altKey || [...key].length !== 1) return;
        event.preventDefault();
        const letter = key.toLocaleLowerCase();
        const time = Date.now();
        const letters = (time - search.current.time < 700 ? search.current.letters : '') + letter;
        search.current = { letters, time };
        const repeat = [...letters].every(character => character === letter);
        const start = repeat ? activeIndex + 1 : Math.max(0, activeIndex);
        const match = [...choices.slice(start), ...choices.slice(0, start)]
          .find(option => option.label.trimStart().toLocaleLowerCase().startsWith(repeat ? letter : letters));
        highlight(match?.value ?? active ?? value);
      }
    }
  }

  function optionId(index: number) {
    return `${listId}-${index}`;
  }

  function renderOption({ label: optionLabel, value: option }: ChoiceOption, index: number) {
    return (
      <div
        key={option}
        id={optionId(index)}
        className="iui-select-option"
        role="option"
        aria-selected={option === value}
        data-highlighted={index === activeIndex ? '' : undefined}
        onPointerMove={(event) => {
          if (open && event.pointerType === 'mouse' && option !== active) highlight(option, true);
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => commit(option)}
      >
        <span className="iui-select-indicator" aria-hidden="true">
          {option === value && <Check />}
        </span>
        <span>{optionLabel}</span>
      </div>
    );
  }

  return (
    <div className="iui-field" data-size={size} data-disabled={disabled}>
      <label id={labelId} htmlFor={id}>{label}</label>
      <button
        ref={bindTrigger}
        id={id}
        className="iui-select-trigger"
        type="button"
        data-radius={radius}
        role="combobox"
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(activeIndex) : undefined}
        disabled={disabled}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          if (open) close();
          else highlight(value);
        }}
        onBlur={(event) => {
          if (!open) return;
          if (menuRef.current?.contains(event.relatedTarget)) {
            event.currentTarget.focus({ preventScroll: true });
          } else close();
        }}
      >
        <span>{selectedLabel}</span>
        <ChevronDown className="iui-select-chevron" aria-hidden="true" />
      </button>
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
      {(open || (motion === 'anchored' && retainMenu)) && triggerRef.current && createPortal(
        <div
          ref={menuRef}
          id={listId}
          className="iui-select-menu"
          role="listbox"
          aria-labelledby={labelId}
          aria-hidden={open ? undefined : true}
          inert={!open}
          data-size={size}
          data-motion={motion}
          data-open={open}
          tabIndex={open ? -1 : undefined}
        >
          {sections ? sections.map(({ label, start, end }) => (
            <div key={label} role="group" aria-label={label} className="iui-select-group">
              <div aria-hidden="true" className="iui-select-group-title">{label}</div>
              {choices.slice(start, end).map((choice, index) => renderOption(choice, start + index))}
            </div>
          )) : choices.map(renderOption)}
        </div>,
        container ?? triggerRef.current.ownerDocument.body,
      )}
    </div>
  );
}
