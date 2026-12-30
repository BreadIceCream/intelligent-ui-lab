import type { UINode } from '@iui/protocol';
import { CircleCheck, CircleX, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import './foundations.css';

type Props<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type Container<Type extends UINode['type']> = Props<Type> & { children: ReactNode };
type Defaulted<Options, Key extends keyof Options> = Omit<Options, Key> & Partial<Pick<Options, Key>>;

export function Stack({ direction = 'column', gap, columnGap, rowGap, padding, paddingX, paddingY, grow, align, justify, wrap = false, children }:
  Defaulted<Container<'Stack'>, 'direction'>) {
  return (
    <div className="iui-stack" data-direction={direction} data-gap={gap} data-column-gap={columnGap} data-row-gap={rowGap}
      data-padding={padding} data-padding-x={paddingX} data-padding-y={paddingY} data-grow={grow}
      data-align={align} data-justify={justify} data-wrap={wrap}>
      {children}
    </div>
  );
}

export function Spacer({ size = 'md', orientation = 'vertical', grow = false }: Props<'Spacer'>) {
  return <span className="iui-spacer" data-size={size} data-orientation={orientation} data-grow={grow} aria-hidden="true" />;
}

export function ScrollArea({ label, height = 'md', radius, children }: Defaulted<Container<'ScrollArea'>, 'height'>) {
  return (
    <div className="iui-scroll-area" data-height={height} data-radius={radius} role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function AspectRatio({ ratio = '16:9', radius, children }: Defaulted<Container<'AspectRatio'>, 'ratio'>) {
  return <div className="iui-aspect-ratio" data-ratio={ratio} data-radius={radius}>{children}</div>;
}

export function Spinner({ label, size = 'md', tone = 'neutral' }: Props<'Spinner'>) {
  return (
    <span className="iui-spinner" data-size={size} data-tone={tone} role="status">
      <span className="iui-spinner-indicator" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Skeleton({ label, lines = 3, size = 'md', animate = true, radius }: Props<'Skeleton'>) {
  return (
    <div className="iui-skeleton" data-size={size} data-animate={animate} role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="iui-skeleton-line" data-radius={radius} aria-hidden="true" />
      ))}
    </div>
  );
}

const alertGlyphs = { accent: Info, info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleX };

export function Alert({ content, title, tone = 'neutral', radius }: Props<'Alert'>) {
  const Glyph = tone === 'neutral' ? undefined : alertGlyphs[tone];
  return (
    <div className="iui-alert" data-tone={tone} data-radius={radius} role={tone === 'warning' || tone === 'danger' ? 'alert' : 'status'}>
      {Glyph && <Glyph className="iui-alert-icon" size="1.125em" aria-hidden="true" />}
      <div>
        {title && <strong className="iui-alert-title">{title}</strong>}
        <p>{content}</p>
      </div>
    </div>
  );
}
