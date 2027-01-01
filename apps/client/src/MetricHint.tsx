import { Info } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './metric-hint.css';

function positionHint(button: HTMLButtonElement, tip: HTMLSpanElement, window: Window) {
  const viewport = window.visualViewport;
  const inset = 8;
  const gap = 6;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const dialog = button.closest('dialog')?.getBoundingClientRect();
  const left = Math.max(viewportLeft, dialog?.width ? dialog.left : viewportLeft) + inset;
  const top = Math.max(viewportTop, dialog?.height ? dialog.top : viewportTop) + inset;
  const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth);
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const right = Math.min(viewportRight, dialog?.width ? dialog.right : viewportRight) - inset;
  const bottom = Math.min(viewportBottom, dialog?.height ? dialog.bottom : viewportBottom) - inset;
  const trigger = button.getBoundingClientRect();
  if (trigger.bottom < top - inset || trigger.top > bottom + inset) return false;

  const anchor = button.closest('dt, h4, [data-hint-anchor]') ?? button;
  const reading = anchor.nextElementSibling;
  const aboveEnd = Math.min(bottom, anchor.getBoundingClientRect().top - gap);
  const belowStart = Math.max(top, (reading?.matches('dd, table') ? reading : anchor).getBoundingClientRect().bottom + gap);
  const above = Math.max(0, aboveEnd - top);
  const below = Math.max(0, bottom - belowStart);
  tip.style.setProperty('--metric-hint-width', `${Math.max(0, right - left)}px`);
  const opensAbove = above >= tip.scrollHeight || above > below;
  tip.style.maxHeight = `${opensAbove ? above : below}px`;
  const width = tip.offsetWidth;
  const centered = trigger.left + (trigger.width - width) / 2;
  tip.style.left = `${Math.max(left, Math.min(centered, right - width))}px`;
  tip.style.top = `${opensAbove ? aboveEnd - tip.offsetHeight : belowStart}px`;
  return true;
}

export function MetricHint({ label, iconOnly = false, children }: { label: string; iconOnly?: boolean; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const portal = iconOnly ? trigger.current?.closest('dialog') ?? trigger.current?.ownerDocument.body : undefined;
  const nativePopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

  useLayoutEffect(() => {
    const button = trigger.current;
    const tip = popup.current;
    const owner = button?.ownerDocument;
    const window = owner?.defaultView;
    if (!open || !button || !tip || !owner || !window) return;
    tip.showPopover?.();
    const place = (event?: Event) => {
      if (event?.target === tip) return;
      if (!positionHint(button, tip, window)) setOpen(false);
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      window.visualViewport?.removeEventListener('resize', place);
      if (tip.isConnected) tip.hidePopover?.();
    };
  }, [open]);

  useEffect(() => {
    const owner = trigger.current?.ownerDocument;
    if (!open || !owner) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    owner.addEventListener('keydown', closeOnEscape, true);
    owner.addEventListener('pointerdown', closeOutside, true);
    return () => {
      owner.removeEventListener('keydown', closeOnEscape, true);
      owner.removeEventListener('pointerdown', closeOutside, true);
    };
  }, [open]);

  const tip = open && <span ref={popup} id={id} role="tooltip" className="metric-hint-tooltip"
    popover={nativePopover ? 'manual' : undefined}>{children}</span>;
  return (
    <>
      <button ref={trigger} type="button" className={iconOnly ? 'metric-hint-trigger' : 'metric-hint-trigger experiment-metric-trigger'}
        data-icon-only={iconOnly || undefined} aria-label={`说明：${label}`} aria-describedby={open ? id : undefined}
        onPointerEnter={event => {
          // 触屏弹窗可以在上次点按处合成鼠标进入事件。只在支持悬停时自动展开。
          const view = event.currentTarget.ownerDocument.defaultView;
          if (event.pointerType !== 'touch' && !view?.matchMedia?.('(any-hover: none)').matches) setOpen(true);
        }}
        onPointerLeave={event => { if (event.pointerType !== 'touch') setOpen(false); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>
        {!iconOnly && label}<Info aria-hidden="true" />
      </button>
      {portal ? createPortal(tip, portal) : tip}
    </>
  );
}
