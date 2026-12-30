import type { UINode } from '@iui/protocol';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ControlDescription, useControlDescription } from './control-description';
import './date-picker.css';

type DatePickerProps = Pick<Extract<UINode, { type: 'DatePicker' }>['props'], 'size' | 'description' | 'radius'> & {
  label: string;
  value: string;
  disabled?: boolean;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
};

const dayLength = 86_400_000;
const weekLength = 7;
const earliestDate = Date.parse('0001-01-01');
const latestDate = Date.parse('9999-12-31');
const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];

// 使用 UTC 的日期字段进行日历运算，避免夏令时和本地时区改变日期。
function calendarDay(year: number, month: number, day: number) {
  return new Date(0).setUTCFullYear(year, month, day);
}

function dateString(day: number) {
  return new Date(day).toISOString().slice(0, 10);
}

function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const day = Date.parse(value);
  if (day >= earliestDate && day <= latestDate && dateString(day) === value) return day;
}

function shiftMonth(day: number, amount: number) {
  const current = new Date(day);
  const year = current.getUTCFullYear();
  const month = current.getUTCMonth() + amount;
  const lastDay = new Date(calendarDay(year, month + 1, 0)).getUTCDate();
  return calendarDay(year, month, Math.min(current.getUTCDate(), lastDay));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function positionCalendar(trigger: HTMLButtonElement, calendar: HTMLDivElement, window: Window) {
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? (window.document.documentElement.clientWidth || window.innerWidth);
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const rootFont = Number.parseFloat(window.getComputedStyle(window.document.documentElement).fontSize) || 16;
  const inset = rootFont / 2;
  const gap = rootFont / 2;
  const rect = trigger.getBoundingClientRect();
  if (rect.bottom < viewportTop || rect.top > viewportBottom) return false;

  const safeLeft = viewportLeft + inset;
  const safeRight = viewportLeft + viewportWidth - inset;
  calendar.style.maxWidth = `${Math.max(0, safeRight - safeLeft)}px`;
  const width = calendar.offsetWidth;
  calendar.style.left = `${clamp(rect.left + (rect.width - width) / 2, safeLeft, Math.max(safeLeft, safeRight - width))}px`;

  const safeTop = viewportTop + inset;
  const safeBottom = viewportBottom - inset;
  const belowStart = Math.max(safeTop, rect.bottom + gap);
  const aboveEnd = Math.min(safeBottom, rect.top - gap);
  const naturalHeight = calendar.scrollHeight + calendar.offsetHeight - calendar.clientHeight;
  const below = safeBottom - belowStart;
  const above = aboveEnd - safeTop;
  const opensUp = below < naturalHeight && above > below;
  const available = opensUp ? above : below;

  // 视口过矮时让弹层覆盖触发器，保留可滚动的日期网格。
  if (available < Math.min(naturalHeight, 8 * rootFont)) {
    calendar.style.maxHeight = `${Math.max(0, safeBottom - safeTop)}px`;
    calendar.style.top = `${safeTop}px`;
    calendar.dataset.side = 'viewport';
  } else {
    calendar.style.maxHeight = `${available}px`;
    calendar.style.top = `${opensUp ? aboveEnd - calendar.offsetHeight : belowStart}px`;
    calendar.dataset.side = opensUp ? 'top' : 'bottom';
  }
  return true;
}

export function DatePicker({ label, value, size, disabled, min, max, description, radius, onChange }: DatePickerProps) {
  const { id, descriptionId } = useControlDescription(description);
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const dialogId = `${id}-calendar`;
  const monthId = `${id}-month`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const activeDayRef = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const minimum = min === undefined ? earliestDate : parseDate(min);
  const maximum = max === undefined ? latestDate : parseDate(max);
  const hasRange = minimum !== undefined && maximum !== undefined && minimum <= maximum;
  const unavailable = disabled || !hasRange;
  const open = !unavailable && active !== null;
  const selected = parseDate(value);
  const now = new Date();
  const today = calendarDay(now.getFullYear(), now.getMonth(), now.getDate());
  const start = minimum ?? earliestDate;
  const end = maximum ?? latestDate;
  const focused = clamp(active ?? selected ?? today, start, end);
  const current = new Date(focused);
  const year = current.getUTCFullYear();
  const month = current.getUTCMonth();
  const monthStart = calendarDay(year, month, 1);
  const nextMonthStart = calendarDay(year, month + 1, 1);
  const weekday = new Date(monthStart).getUTCDay();
  const firstCell = monthStart - weekday * dayLength;
  const weekCount = Math.ceil((weekday + (nextMonthStart - monthStart) / dayLength) / weekLength);

  function closeAndRestoreFocus() {
    setActive(null);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function selectDate(day: number) {
    if (unavailable || day < start || day > end) return;
    closeAndRestoreFocus();
    const next = dateString(day);
    if (next !== value) onChange(next);
  }

  useEffect(() => {
    if (unavailable) setActive(null);
  }, [unavailable]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const calendar = calendarRef.current;
    const document = trigger?.ownerDocument;
    const window = document?.defaultView;
    if (!open || !trigger || !calendar || !document || !window) return;

    function close() {
      setActive(null);
    }

    const place = (event?: Event) => {
      if (event?.target !== calendar && !positionCalendar(trigger, calendar, window)) close();
    };
    const dismissOutside = (event: Event) => {
      const target = event.target as Node;
      if (!trigger.contains(target) && !calendar.contains(target)) close();
    };
    const viewport = window.visualViewport;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => place());
    place();
    observer?.observe(trigger);
    observer?.observe(calendar);
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('click', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('blur', close);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);

    return () => {
      observer?.disconnect();
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('click', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', close);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open, monthStart]);

  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    const day = activeDayRef.current;
    if (!open || !calendar || !day) return;
    day.focus({ preventScroll: true });
    const calendarRect = calendar.getBoundingClientRect();
    const dayRect = day.getBoundingClientRect();
    if (dayRect.top < calendarRect.top) calendar.scrollTop -= calendarRect.top - dayRect.top;
    else if (dayRect.bottom > calendarRect.bottom) calendar.scrollTop += dayRect.bottom - calendarRect.bottom;
  }, [open, focused]);

  function onCalendarKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
    } else if (event.key === 'Tab') {
      const stops = event.currentTarget.querySelectorAll('button:not(:disabled):not([tabindex="-1"])');
      const edge = stops[event.shiftKey ? 0 : stops.length - 1];
      // 从触发器继续页面的 Tab 顺序，避免顺着 portal 跳到文档尾部。
      if (event.target === edge) closeAndRestoreFocus();
    }
  }

  function onDayKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const activeWeekday = current.getUTCDay();
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = focused - dayLength; break;
      case 'ArrowRight': next = focused + dayLength; break;
      case 'ArrowUp': next = focused - weekLength * dayLength; break;
      case 'ArrowDown': next = focused + weekLength * dayLength; break;
      case 'Home': next = focused - activeWeekday * dayLength; break;
      case 'End': next = focused + (weekLength - 1 - activeWeekday) * dayLength; break;
      case 'PageUp': next = shiftMonth(focused, event.shiftKey ? -12 : -1); break;
      case 'PageDown': next = shiftMonth(focused, event.shiftKey ? 12 : 1); break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (!event.repeat) selectDate(focused);
        return;
      default: return;
    }
    event.preventDefault();
    setActive(clamp(next, start, end));
  }

  return (
    <div className="iui-field iui-date-picker" data-size={size} data-disabled={unavailable}>
      <label id={labelId} htmlFor={id}>{label}</label>
      <button
        ref={triggerRef}
        id={id}
        className="iui-date-picker-trigger"
        type="button"
        data-radius={radius}
        aria-labelledby={`${labelId} ${valueId}`}
        aria-describedby={descriptionId}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        disabled={unavailable}
        onClick={() => setActive(open ? null : focused)}
        onKeyDown={event => {
          if (unavailable || open || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(focused);
          }
        }}
      >
        <CalendarDays aria-hidden="true" />
        <span id={valueId}>{value}</span>
        <ChevronDown className="iui-date-picker-chevron" aria-hidden="true" />
      </button>
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
      {open && triggerRef.current && createPortal(
        <div
          ref={calendarRef}
          id={dialogId}
          className="iui-date-picker-calendar"
          role="dialog"
          aria-labelledby={labelId}
          onKeyDown={onCalendarKeyDown}
        >
          <div className="iui-date-picker-month-bar">
            <button type="button" aria-label="上个月" disabled={monthStart <= start}
              onClick={() => setActive(clamp(shiftMonth(focused, -1), start, end))}>
              <ChevronLeft aria-hidden="true" />
            </button>
            <h2 id={monthId} aria-live="polite">{year}年{month + 1}月</h2>
            <button type="button" aria-label="下个月" disabled={nextMonthStart > end}
              onClick={() => setActive(clamp(shiftMonth(focused, 1), start, end))}>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <table className="iui-date-picker-grid" role="grid" aria-labelledby={monthId}>
            <thead>
              <tr>
                {weekdayNames.map(name => <th key={name} scope="col" aria-label={`星期${name}`}>周{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: weekCount }, (_, week) => (
                <tr key={week}>
                  {weekdayNames.map((name, column) => {
                    const day = firstCell + (week * weekLength + column) * dayLength;
                    if (day < monthStart || day >= nextMonthStart) return <td key={name} role="gridcell" />;
                    const dayNumber = new Date(day).getUTCDate();
                    return (
                      <td key={name} role="gridcell" aria-selected={day === selected}>
                        <button
                          ref={day === focused ? activeDayRef : undefined}
                          type="button"
                          className="iui-date-picker-day"
                          aria-label={`${year}年${month + 1}月${dayNumber}日`}
                          aria-current={day === today ? 'date' : undefined}
                          disabled={day < start || day > end}
                          tabIndex={day === focused ? 0 : -1}
                          onKeyDown={onDayKeyDown}
                          onClick={() => selectDate(day)}
                        >
                          {dayNumber}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
        triggerRef.current.ownerDocument.body,
      )}
    </div>
  );
}
