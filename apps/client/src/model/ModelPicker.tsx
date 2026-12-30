import type { ReasoningEffort } from '@iui/protocol';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ReasoningControl } from '../ReasoningControl';
import { effortLabel } from '../reasoning';
import './model-picker.css';

type Props = {
  models: readonly string[];
  model: string;
  effort?: ReasoningEffort;
  disabled: boolean;
  onModel: (model: string) => void;
  onEffort: (effort?: ReasoningEffort) => void;
};

function positionPanel(trigger: HTMLButtonElement, panel: HTMLDivElement, window: Window) {
  const viewport = window.visualViewport;
  const gutter = 12;
  const gap = 6;
  const left = (viewport?.offsetLeft ?? 0) + gutter;
  const top = (viewport?.offsetTop ?? 0) + gutter;
  const width = viewport?.width ?? window.innerWidth;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * gutter;
  const anchor = trigger.getBoundingClientRect();
  if (anchor.bottom < top - gutter || anchor.top > bottom + gutter) return false;

  panel.style.maxWidth = `${Math.max(0, width - 2 * gutter)}px`;
  const above = Math.max(0, anchor.top - gap - top);
  const below = Math.max(0, bottom - anchor.bottom - gap);
  const opensAbove = below < panel.scrollHeight && above > below;
  panel.style.maxHeight = `${opensAbove ? above : below}px`;
  const panelWidth = panel.offsetWidth;
  panel.style.left = `${Math.max(left, Math.min(anchor.right - panelWidth, left + width - 2 * gutter - panelWidth))}px`;
  panel.style.top = `${opensAbove ? anchor.top - gap - panel.offsetHeight : anchor.bottom + gap}px`;
  return true;
}

export function ModelPicker({ models, model, effort, disabled, onModel, onEffort }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const [expanded, setExpanded] = useState(false);
  const [cursor, setCursor] = useState(model);
  const open = expanded && !disabled;
  const nativePopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
  const active = models.includes(cursor) ? cursor : model;

  function toggle() {
    search.current = { text: '', time: 0 };
    setCursor(model);
    setExpanded(!open);
  }

  function dismiss(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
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
    observer?.observe(popup);
    place();
    const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    selected?.focus({ preventScroll: true });
    if (selected && list.current) list.current.scrollTop = Math.max(0, selected.offsetTop - list.current.offsetTop);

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

  function navigateModels(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const current = models.indexOf(active);
    let index: number;
    switch (event.key) {
      case 'ArrowDown': index = Math.min(current + 1, models.length - 1); break;
      case 'ArrowUp': index = Math.max(current - 1, 0); break;
      case 'Home': index = 0; break;
      case 'End': index = models.length - 1; break;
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
        title={`${model} · 推理强度 ${effortLabel(effort)}`} onClick={toggle} onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (open) list.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
            else toggle();
          } else dismiss(event);
        }}>
        <span className="model-picker-name">{model}</span>
        <span className="model-picker-effort" aria-hidden="true">{effortLabel(effort)}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <span id={`${id}-selection`} className="model-sr">{model}，推理强度 {effortLabel(effort)}</span>
      {open && <div ref={panel} id={`${id}-panel`} className="model-picker-panel" popover={nativePopover ? 'manual' : undefined}
        role="dialog" aria-label="选择模型和推理强度" onKeyDown={dismiss}>
        <strong className="model-picker-section-label" id={`${id}-models`}>模型</strong>
        <div className="model-picker-list" ref={list} role="listbox" tabIndex={-1}
          aria-labelledby={`${id}-models`} onKeyDown={navigateModels}>
          {models.map(name => (
            <button key={name} type="button" role="option" aria-selected={name === model} tabIndex={name === active ? 0 : -1}
              onFocus={() => setCursor(name)} onClick={() => { setCursor(name); onModel(name); }}>
              <span>{name}</span>
              {name === model && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <ReasoningControl label="推理强度" model={model} value={effort} onChange={onEffort} />
      </div>}
    </div>
  );
}
