import type { ReasoningEffort } from '@iui/protocol';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ReasoningControl } from '../ReasoningControl';
import { effortLabel } from '../reasoning';
import './model-picker.css';

type Props = {
  models: readonly string[];
  model: string;
  effort: ReasoningEffort;
  disabled: boolean;
  onModel: (model: string) => void;
  onEffort: (effort: ReasoningEffort) => void;
};

const modelAliases = /^(gpt-\d+(?:\.\d+)?)(?:-(astra|sol|luna|terra))?$/u;

function modelLabel(model: string) {
  const match = modelAliases.exec(model);
  if (!match) return model;
  const [, version, alias] = match;
  return `${version.toUpperCase()}${alias ? ` ${alias[0].toUpperCase()}${alias.slice(1)}` : ''}`;
}

function positionPanel(trigger: HTMLButtonElement, panel: HTMLDivElement, window: Window) {
  const viewport = window.visualViewport;
  const gutter = 12;
  const gap = 6;
  const left = (viewport?.offsetLeft ?? 0) + gutter;
  const top = (viewport?.offsetTop ?? 0) + gutter;
  const width = viewport?.width ?? window.innerWidth;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * gutter;
  const anchor = trigger.getBoundingClientRect();
  if (anchor.bottom < top - gutter || anchor.top > bottom + gutter ||
      anchor.right < left - gutter || anchor.left > left + width - gutter) return false;

  panel.style.maxWidth = `${Math.max(0, width - 2 * gutter)}px`;
  const above = Math.max(0, anchor.top - gap - top);
  const below = Math.max(0, bottom - anchor.bottom - gap);
  const preferBelow = window.getComputedStyle(trigger).getPropertyValue('--model-picker-prefer-below').trim() === '1';
  // 双行工具栏优先下开，留出上排入口。内页切换时使用同一条边。
  const opensAbove = preferBelow ? below < Math.min(192, above) : above >= Math.min(192, below);
  panel.style.setProperty('--model-picker-space', `${opensAbove ? above : below}px`);
  const panelWidth = panel.offsetWidth;
  const panelLeft = Math.max(left, Math.min(anchor.right - panelWidth, left + width - 2 * gutter - panelWidth));
  const anchorCenter = anchor.left + anchor.width / 2;
  panel.style.left = `${panelLeft}px`;
  panel.style.top = opensAbove ? '' : `${anchor.bottom + gap}px`;
  panel.style.bottom = opensAbove ? `${window.innerHeight - anchor.top + gap}px` : '';
  panel.style.transformOrigin = `${Math.max(0, Math.min(anchorCenter - panelLeft, panelWidth))}px ${opensAbove ? 'bottom' : 'top'}`;
  panel.dataset.placement = opensAbove ? 'above' : 'below';
  return true;
}

export function ModelPicker({ models, model, effort, disabled, onModel, onEffort }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const modelSwitch = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<'effort' | 'models' | null>(null);
  const [cursor, setCursor] = useState(model);
  const open = expanded && !disabled;
  const nativePopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
  const active = models.includes(cursor) ? cursor : model;

  function showEffort() {
    setView('effort');
    setExpanded(true);
  }

  function showModels() {
    search.current = { text: '', time: 0 };
    setCursor(model);
    setView('models');
  }

  function chooseModel(value: string) {
    onModel(value);
    setView('effort');
  }

  function dismiss(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    if (view === 'models') {
      setView('effort');
      return;
    }
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (disabled) setExpanded(false);
  }, [disabled]);

  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = panel.current;
    const owner = button?.ownerDocument;
    const window = owner?.defaultView;
    if (!open || !button || !popup || !owner || !window) return;

    popup.showPopover?.();
    const place = (event?: Event) => {
      if (event?.target instanceof Node && popup.contains(event.target)) return;
      if (!positionPanel(button, popup, window)) setExpanded(false);
    };
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !button.contains(event.target) && !popup.contains(event.target)) {
        setExpanded(false);
      }
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => place()) : undefined;
    observer?.observe(button);
    place();
    owner.addEventListener('focusin', closeOutside);
    owner.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      observer?.disconnect();
      owner.removeEventListener('focusin', closeOutside);
      owner.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      if (popup.isConnected) popup.hidePopover?.();
    };
  }, [open]);

  useLayoutEffect(() => {
    const popup = panel.current;
    if (open || !popup) return;
    const leaving = popup.getAnimations?.() ?? [];
    if (!leaving.length) {
      setView(null);
      return;
    }
    let cancelled = false;
    // 退出仍保持同一张浮层；重开时取消卸载并从当前动画位置继续。
    void Promise.allSettled(leaving.map(animation => animation.finished)).then(() => {
      if (!cancelled) setView(null);
    });
    return () => { cancelled = true; };
  }, [open, view]);

  useLayoutEffect(() => {
    if (!open) return;
    if (view === 'effort') {
      modelSwitch.current?.focus({ preventScroll: true });
    } else {
      const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      selected?.focus({ preventScroll: true });
      selected?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open, view]);

  function navigateModels(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const current = models.indexOf(active);
    let index: number;
    switch (event.key) {
      case 'ArrowDown': index = Math.min(current + 1, models.length - 1); break;
      case 'ArrowUp': index = Math.max(current - 1, 0); break;
      case 'Home': index = 0; break;
      case 'End': index = models.length - 1; break;
      case 'Enter':
      case ' ':
        if (event.target === event.currentTarget) {
          event.preventDefault();
          if (current !== -1) chooseModel(active);
        }
        return;
      default: {
        if (event.key.length !== 1 || event.key === ' ') return;
        const time = Date.now();
        const letter = event.key.toLowerCase();
        const text = (time - search.current.time < 700 ? search.current.text : '') + letter;
        search.current = { text, time };
        const prefix = [...text].every(character => character === letter) ? letter : text;
        const start = prefix.length === 1 ? current + 1 : current;
        const match = [...models.slice(start), ...models.slice(0, start)].find(name => name.toLowerCase().startsWith(prefix));
        if (!match) return;
        index = models.indexOf(match);
      }
    }
    event.preventDefault();
    list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[index]?.focus();
  }

  return (
    <div className="model-model-picker">
      <button type="button" ref={trigger} className="model-picker-trigger" role="combobox"
        aria-label="模型" aria-describedby={`${id}-selection`} aria-haspopup="dialog"
        aria-controls={open ? `${id}-panel` : undefined} aria-expanded={open} disabled={disabled}
        title={`${model} · 推理强度 ${effortLabel(effort)}`} onClick={() => {
          if (open) setExpanded(false);
          else showEffort();
        }} onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) showEffort();
            else if (view === 'models') list.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
            else modelSwitch.current?.focus();
          } else dismiss(event);
        }}>
        <span className="model-picker-name">{modelLabel(model)}</span>
        <span className="model-picker-effort" aria-hidden="true">{effortLabel(effort)}</span>
      </button>
      <span id={`${id}-selection`} className="model-sr">{model}，推理强度 {effortLabel(effort)}</span>
      {view && <div ref={panel} id={`${id}-panel`} className="model-picker-panel" data-open={open} data-view={view}
        popover={nativePopover ? 'manual' : undefined}
        role="dialog" aria-hidden={!open} inert={!open}
        aria-label={view === 'models' ? '选择模型' : '选择模型和推理强度'} onKeyDown={dismiss}>
        {view === 'models' ? (
          <div key="models" className="model-picker-view model-picker-models">
            <div className="model-picker-list-head">
              <button type="button" className="model-picker-icon-button" aria-label="返回推理强度" title="返回推理强度" onClick={() => setView('effort')}>
                <ChevronLeft size={17} aria-hidden="true" />
              </button>
              <strong>选择模型</strong>
            </div>
            <div className="model-picker-list" ref={list} role="listbox" tabIndex={-1} aria-label="模型" onKeyDown={navigateModels}>
              {models.map(name => (
                <button key={name} type="button" role="option" aria-label={name} title={name}
                  aria-selected={name === model} tabIndex={name === active ? 0 : -1}
                  onFocus={() => setCursor(name)} onClick={() => chooseModel(name)}>
                  <span>{modelLabel(name)}</span>
                  {name === model && <Check size={16} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div key="effort" className="model-picker-view model-picker-strength">
            <button type="button" ref={modelSwitch} className="model-picker-switch" aria-label="选择模型"
              aria-haspopup="dialog" aria-describedby={`${id}-selection`} title={model} onClick={showModels}>
              <strong>{effortLabel(effort)}</strong>
              <span><span>{modelLabel(model)}</span><ChevronRight size={13} aria-hidden="true" /></span>
            </button>
            <ReasoningControl label="推理强度" value={effort} onChange={onEffort} />
          </div>
        )}
      </div>}
    </div>
  );
}
