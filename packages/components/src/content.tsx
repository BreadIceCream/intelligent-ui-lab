import type { IconName, ImageAsset, UINode } from '@iui/protocol';
import { Calendar, Check, ChevronDown, Clock, Coffee, Heart, MapPin, Mountain, Star } from 'lucide-react';
import { Children, type ReactNode } from 'react';
import './content.css';

type NodeProps<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type WithChildren<Props> = Props & { children: ReactNode };

export function Card({ children, padding, gap, align, radius, surface, border }: WithChildren<NodeProps<'Card'>>) {
  return (
    <div
      className="iui-box iui-card"
      data-padding={padding}
      data-gap={gap}
      data-align={align}
      data-radius={radius}
      data-surface={surface}
      data-border={border}
    >
      {children}
    </div>
  );
}

export function List({ ordered, density, marker, children }: WithChildren<NodeProps<'List'>>) {
  const Element = ordered ? 'ol' : 'ul';

  return (
    <Element className="iui-list" data-density={density} data-marker={marker} role={marker === 'none' ? 'list' : undefined}>
      {Children.map(children, (child) => <li>{child}</li>)}
    </Element>
  );
}

export function Disclosure({ label, defaultOpen, variant, size, children }: WithChildren<NodeProps<'Disclosure'>>) {
  return (
    <details className="iui-disclosure" data-variant={variant} data-size={size} open={defaultOpen}>
      <summary>
        <span>{label}</span>
        <ChevronDown aria-hidden="true" focusable="false" />
      </summary>
      <div className="iui-disclosure-content">{children}</div>
    </details>
  );
}

const imageSources = {
  alpine: new URL('./assets/alpine.svg', import.meta.url).href,
  coast: new URL('./assets/coast.svg', import.meta.url).href,
} satisfies Record<ImageAsset, string>;

export function Image({ asset, alt, aspectRatio, fit, radius, width }: NodeProps<'Image'>) {
  return (
    <img
      className="iui-image"
      alt={alt}
      src={imageSources[asset]}
      data-aspect-ratio={aspectRatio}
      data-fit={fit}
      data-radius={radius}
      data-width={width}
      decoding="async"
    />
  );
}

const icons = {
  calendar: Calendar,
  clock: Clock,
  location: MapPin,
  mountain: Mountain,
  star: Star,
  check: Check,
  coffee: Coffee,
  heart: Heart,
} satisfies Record<IconName, typeof Calendar>;

export function IconGlyph({ name }: { name: IconName }) {
  const Glyph = icons[name];
  return <Glyph aria-hidden="true" focusable="false" />;
}

export function Icon({ name, label, size, color }: NodeProps<'Icon'>) {
  return (
    <span className="iui-icon" role="img" aria-label={label} data-size={size} data-color={color}>
      <IconGlyph name={name} />
    </span>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/u);

  if (words.length === 1) {
    const initials = Array.from(graphemes.segment(words[0]), ({ segment }) => segment).slice(0, 2);
    return initials.join('').toLocaleUpperCase();
  }

  return [words[0], words[words.length - 1]]
    .map((word) => graphemes.segment(word).containing(0)?.segment ?? '')
    .join('')
    .toLocaleUpperCase();
}

export function Avatar({ name, size, shape }: NodeProps<'Avatar'>) {
  return (
    <span className="iui-avatar" role="img" aria-label={name} data-size={size} data-shape={shape}>
      <span aria-hidden="true">{getInitials(name)}</span>
    </span>
  );
}

export function Badge({ content, tone, size, variant }: NodeProps<'Badge'>) {
  return <span className="iui-badge" data-tone={tone} data-size={size} data-variant={variant}>{content}</span>;
}

export function CodeBlock({ code, language, size, wrap }: NodeProps<'CodeBlock'>) {
  return (
    <div className="iui-code-block" data-size={size} data-wrap={wrap}>
      {language && <span className="iui-code-language">{language}</span>}
      <pre role="region" aria-label={language ? `${language} 代码` : '代码'} tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

type TableProps = Omit<NodeProps<'Table'>, 'columns' | 'rows'> & {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
};

export function Table({ caption, columns, rows, density, striped, align }: TableProps) {
  return (
    <div className="iui-table-scroll" role="region" aria-label={caption} tabIndex={0}>
      <table className="iui-table" data-density={density} data-striped={striped} data-align={align}>
        <caption>{caption}</caption>
        <thead>
          <tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
