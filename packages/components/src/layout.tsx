import type { UINode } from '@iui/protocol';
import { formatNumber } from './format-number';
import { useCopyNumberRef } from './copy-scope';
import { useId, type ReactNode } from 'react';
import './text-colors.css';

type Props<T extends UINode['type']> = Extract<UINode, { type: T }>['props'];
type LayoutProps<T extends 'Box' | 'Row' | 'Grid'> = Props<T> & { children: ReactNode };

export function Box({ children, padding, paddingX, paddingY, gap, grow, align, surface, radius, border }: LayoutProps<'Box'>) {
  return (
    <div className="iui-box" data-padding={padding} data-padding-x={paddingX} data-padding-y={paddingY}
      data-gap={gap} data-grow={grow} data-align={align}
      data-surface={surface} data-radius={radius} data-border={border}>
      {children}
    </div>
  );
}

export function Row({ children, padding, paddingX, paddingY, gap, columnGap, rowGap, grow, align, justify, wrap }: LayoutProps<'Row'>) {
  return (
    <div className="iui-row" data-padding={padding} data-padding-x={paddingX} data-padding-y={paddingY}
      data-gap={gap} data-column-gap={columnGap} data-row-gap={rowGap} data-grow={grow}
      data-align={align} data-justify={justify} data-wrap={wrap}>
      {children}
    </div>
  );
}

export function Grid({ children, padding, paddingX, paddingY, gap, columnGap, rowGap, grow, columns }: LayoutProps<'Grid'>) {
  return (
    <div className="iui-grid" data-padding={padding} data-padding-x={paddingX} data-padding-y={paddingY}
      data-gap={gap} data-column-gap={columnGap} data-row-gap={rowGap} data-grow={grow} data-columns={columns}>
      {children}
    </div>
  );
}

export function Text({ content, color, size, weight, align, italic, decoration }: Props<'Text'>) {
  return (
    <p className="iui-text" data-color={color} data-size={size} data-weight={weight} data-align={align}
      data-italic={italic} data-decoration={decoration}>{content}</p>
  );
}

export function Heading({ content, level, align, weight, color }: Props<'Heading'>) {
  const Tag = level === 1 ? 'h1' : level === 3 ? 'h3' : 'h2';
  return <Tag className="iui-heading" data-level={level} data-align={align} data-weight={weight} data-color={color}>{content}</Tag>;
}

export function Divider({ variant, weight, orientation }: Props<'Divider'>) {
  return <hr className="iui-divider" data-variant={variant} data-weight={weight} data-orientation={orientation} aria-orientation={orientation} />;
}

type ValueProps = Pick<Props<'Value'>, 'size' | 'weight' | 'unit' | 'prefix' | 'tone' | 'emphasis' | 'align'> & {
  value: number;
  precision?: number;
};

export function Value({ value, unit, precision, size, weight, prefix, tone, emphasis, align }: ValueProps) {
  const copyRef = useCopyNumberRef<HTMLSpanElement>(value, precision, unit, prefix);
  const numberText = formatNumber(value, precision);

  return (
    <span ref={copyRef} className="iui-value" data-size={size} data-weight={weight} data-tone={tone} data-emphasis={emphasis} data-align={align}>
        {prefix}{numberText}{unit === '%' && emphasis ? unit : unit && <span className="iui-value-unit"> {unit}</span>}
    </span>
  );
}

export function Progress({ label, value, size, tone, showLabel = true }: Props<'Progress'>) {
  const id = useId();
  const copyRef = useCopyNumberRef<HTMLSpanElement>(value, undefined, '%');

  return (
    <div className="iui-progress" data-size={size} data-tone={tone}>
      {showLabel && (
        <div className="iui-progress-header">
          <label htmlFor={id}>{label}</label>
          <span ref={copyRef} aria-hidden="true">{formatNumber(value)}%</span>
        </div>
      )}
      <progress id={id} aria-label={showLabel ? undefined : label} max={100} value={value} />
    </div>
  );
}
