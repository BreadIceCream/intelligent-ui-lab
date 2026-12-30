import type { UINode } from '@iui/protocol';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Children, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from './controls';
import { useBusinessCopy } from './copy-scope';
import './primitives.css';

export { Formula } from './Formula';

type Props<K extends UINode['type']> = Extract<UINode, { type: K }>['props'];

export function Show({ when, children }: Props<'Show'> & { children: ReactNode }) {
  return when ? <>{children}</> : null;
}

export function Link({ href, label, size, variant }: Props<'Link'>) {
  return (
    <a className="iui-link" data-variant={variant} data-size={size} href={href}
      target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      <span>{label}</span>
      <bdi dir="ltr">{new URL(href).hostname}</bdi>
      <ArrowUpRight size="1em" strokeWidth={1.75} aria-hidden="true" />
    </a>
  );
}

export function CopyButton({
  text, label = '复制', variant = 'secondary', icon = 'copy', size, disabled, tone, radius, fullWidth,
}: Props<'CopyButton'>) {
  const businessText = useBusinessCopy();
  const [feedback, setFeedback] = useState<'已复制' | '复制失败'>();
  const pending = useRef(0);
  useEffect(() => {
    setFeedback(undefined);
    return () => { pending.current++; };
  }, [text]);
  useEffect(() => {
    if (!feedback) return;
    const timeout = setTimeout(() => setFeedback(undefined), 2400);
    return () => clearTimeout(timeout);
  }, [feedback]);

  async function copy() {
    const request = ++pending.current;
    try {
      await navigator.clipboard.writeText(businessText(text));
      if (request === pending.current) setFeedback('已复制');
    } catch {
      if (request === pending.current) setFeedback('复制失败');
    }
  }

  return (
    <span className="iui-copy" data-full-width={fullWidth}>
      <Button onClick={copy} label={label} icon={feedback === '已复制' ? 'check' : icon}
        variant={variant} disabled={disabled} size={size} tone={tone} radius={radius} fullWidth={fullWidth} />
      <span role="status" data-error={feedback === '复制失败'}>{feedback}</span>
    </span>
  );
}

export function Carousel({ label, columns = 3, gap, children }: Props<'Carousel'> & { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [edges, setEdges] = useState({ first: true, last: true });
  const count = Children.count(children);

  useEffect(() => {
    const list = ref.current!;
    const update = () => {
      const first = list.scrollLeft < 1;
      const last = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
      setEdges(prev => prev.first === first && prev.last === last ? prev : { first, last });
    };
    update();
    list.addEventListener('scroll', update);
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    resize?.observe(list);
    if (list.firstElementChild) resize?.observe(list.firstElementChild);
    return () => {
      list.removeEventListener('scroll', update);
      resize?.disconnect();
    };
  }, [columns, gap, count]);

  function step(direction: number) {
    const list = ref.current!;
    const [first, next] = list.children;
    if (!next) return;
    list.scrollBy({ left: direction * (next.getBoundingClientRect().left - first.getBoundingClientRect().left) });
  }

  return (
    <section className="iui-carousel" aria-label={label} data-gap={gap}
      style={{ '--iui-columns': columns } as CSSProperties}>
      <div className="iui-carousel-header">
        <strong>{label}</strong>
        {!(edges.first && edges.last) && <div className="iui-carousel-controls">
          <button type="button" disabled={edges.first} aria-label="上一项" aria-controls={id} onClick={() => step(-1)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" disabled={edges.last} aria-label="下一项" aria-controls={id} onClick={() => step(1)}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>}
      </div>
      <div className="iui-carousel-track" ref={ref} id={id} role="list" aria-label={label} tabIndex={edges.first && edges.last ? -1 : 0}>
        {Children.map(children, child => <div role="listitem">{child}</div>)}
      </div>
    </section>
  );
}
