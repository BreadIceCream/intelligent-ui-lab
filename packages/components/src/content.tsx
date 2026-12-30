import type { IconName, ImageAsset, UINode } from '@iui/protocol';
import {
  ArrowDown, ArrowDownUp, ArrowLeft, ArrowRight, ArrowUp, Bell, Book, Bookmark, Calendar, ChartColumn,
  ChartNoAxesCombined, Check, ChevronDown, CircleAlert, CircleCheck, Clock, CodeXml, Coffee, Copy, Download,
  ExternalLink, Eye, Filter, FlaskConical, Globe, Heart, House, ImageOff, Info, Lock, Mail, MapPin, Minus, Moon,
  Mountain, Pencil, Play, Plus, RotateCcw, Search, Send, ShieldCheck, SlidersHorizontal, Star, Sun, Tag,
  Target, Trash2, TrendingUp, Upload, User, Users, Wallet, Zap,
  type LucideIcon,
} from 'lucide-react';
import { Children, createContext, useContext, useState, type ReactNode } from 'react';
import './content.css';
import './text-colors.css';

type NodeProps<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type WithChildren<Props> = Props & { children: ReactNode };

const cardHeadingTags = ['h2', 'h3', 'h4', 'h5', 'h6'] as const;
const CardHeadingDepth = createContext(0);

export function Card({
  children, padding, paddingX, paddingY, gap, align, radius, surface, border, grow, title,
}: WithChildren<NodeProps<'Card'>>) {
  const depth = useContext(CardHeadingDepth);
  const Title = cardHeadingTags[depth];
  const childDepth = title === undefined ? depth : Math.min(depth + 1, cardHeadingTags.length - 1);
  return (
    <div
      className="iui-box iui-card"
      data-padding={padding}
      data-padding-x={paddingX}
      data-padding-y={paddingY}
      data-gap={gap}
      data-align={align}
      data-radius={radius}
      data-surface={surface}
      data-border={border}
      data-grow={grow}
    >
      {title !== undefined && <Title className="iui-heading iui-card-title" data-level={depth + 2}>{title}</Title>}
      <CardHeadingDepth value={childDepth}>{children}</CardHeadingDepth>
    </div>
  );
}

export function List({ ordered, density, marker, gap, children }: WithChildren<NodeProps<'List'>>) {
  const Element = ordered ? 'ol' : 'ul';

  return (
    <Element className="iui-list" data-density={density} data-marker={marker} data-gap={gap} role={marker === 'none' ? 'list' : undefined}>
      {Children.map(children, (child) => <li>{child}</li>)}
    </Element>
  );
}

export function Disclosure({ label, defaultOpen, variant, size, radius, children }: WithChildren<NodeProps<'Disclosure'>>) {
  return (
    <details className="iui-disclosure" data-variant={variant} data-size={size} data-radius={radius} open={defaultOpen}>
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

export function Image({ asset, alt, aspectRatio, fit, radius, width, loading, border }: NodeProps<'Image'>) {
  const source = Object.hasOwn(imageSources, asset) ? imageSources[asset] : undefined;
  const [request, setRequest] = useState({ source, failed: false });
  if (request.source !== source) setRequest({ source, failed: false });

  const appearance = {
    'data-aspect-ratio': aspectRatio,
    'data-fit': fit,
    'data-radius': radius,
    'data-width': width,
    'data-border': border,
  };
  if (!source || (request.source === source && request.failed)) {
    return (
      <div className="iui-image iui-image-fallback" role={alt ? 'img' : undefined} aria-label={alt || undefined} {...appearance}>
        <ImageOff aria-hidden="true" focusable="false" />
        {alt && <span>{alt}</span>}
      </div>
    );
  }

  return (
    <img
      className="iui-image"
      alt={alt}
      src={source}
      {...appearance}
      loading={loading}
      decoding="async"
      onError={() => setRequest({ source, failed: true })}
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
  flask: FlaskConical,
  target: Target,
  wallet: Wallet,
  settings: SlidersHorizontal,
  info: Info,
  chart: ChartNoAxesCombined,
  shield: ShieldCheck,
  copy: Copy,
  reset: RotateCcw,
  play: Play,
  code: CodeXml,
  external: ExternalLink,
  plus: Plus,
  minus: Minus,
  search: Search,
  filter: Filter,
  download: Download,
  upload: Upload,
  trash: Trash2,
  edit: Pencil,
  send: Send,
  user: User,
  users: Users,
  mail: Mail,
  bell: Bell,
  globe: Globe,
  bookmark: Bookmark,
  lock: Lock,
  eye: Eye,
  'arrow-right': ArrowRight,
  'arrow-left': ArrowLeft,
  'chevron-down': ChevronDown,
  'check-circle': CircleCheck,
  'alert-circle': CircleAlert,
  'bar-chart': ChartColumn,
  'trending-up': TrendingUp,
  sun: Sun,
  moon: Moon,
  zap: Zap,
  book: Book,
  home: House,
  tag: Tag,
} satisfies Record<IconName, LucideIcon>;

const defaultIconStrokeWidth = 1.75;
type IconProps = NodeProps<'Icon'>;

export function IconGlyph({ name, strokeWidth = defaultIconStrokeWidth }: { name: IconName; strokeWidth?: IconProps['strokeWidth'] }) {
  const Glyph = icons[name];
  return <Glyph aria-hidden="true" focusable="false" strokeWidth={strokeWidth} />;
}

export function Icon({ name, d, viewBox = '0 0 24 24', fill, strokeWidth, label, size, color, tile }: IconProps) {
  const pathFill = fill === 'currentColor' ? 'currentColor' : 'none';
  const pathStrokeWidth = strokeWidth ?? (pathFill === 'none' ? defaultIconStrokeWidth : undefined);
  return (
    <span className="iui-icon" role="img" aria-label={label} data-size={size} data-color={color} data-tile={tile}>
      {d !== undefined ? (
        <svg aria-hidden="true" focusable="false" viewBox={viewBox} width={24} height={24}>
          <path
            d={d}
            fill={pathFill}
            fillRule="evenodd"
            stroke={pathStrokeWidth === undefined ? 'none' : 'currentColor'}
            strokeWidth={pathStrokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : name && <IconGlyph name={name} strokeWidth={strokeWidth} />}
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

export function Avatar({ name, size, shape, tone }: NodeProps<'Avatar'>) {
  return (
    <span className="iui-avatar" role="img" aria-label={name} data-size={size} data-shape={shape} data-tone={tone}>
      <span aria-hidden="true">{getInitials(name)}</span>
    </span>
  );
}

export function Badge({ content, tone, size, variant, dot, radius }: NodeProps<'Badge'>) {
  return (
    <span className="iui-badge" data-tone={tone} data-size={size} data-variant={variant} data-dot={dot} data-radius={radius}>
      {content}
    </span>
  );
}

export function CodeBlock({ code, language, size, wrap, radius }: NodeProps<'CodeBlock'>) {
  return (
    <div className="iui-code-block" data-size={size} data-wrap={wrap} data-radius={radius}>
      {language && <span className="iui-code-language"><IconGlyph name="code" />{language}</span>}
      <pre role="region" aria-label={language ? `${language} 代码` : '代码'} tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

type TableProps = Omit<NodeProps<'Table'>, 'columns' | 'rows' | 'columnAligns'> & {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
  columnAligns?: Readonly<NonNullable<NodeProps<'Table'>['columnAligns']>>;
};

type TableSort = { column: number; label: string; direction: 'ascending' | 'descending' };

const tableCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const numericCell = /^([$€£¥￥]?)\s*([+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([%°\p{L}/]*)$/u;

function parseNumericCell(cell: string) {
  const match = numericCell.exec(cell.trim());
  if (!match) return undefined;
  const [, prefix, digits, unit] = match;
  const value = Number(digits.replaceAll(',', '').replace('−', '-'));
  return Number.isFinite(value) ? { prefix, value, unit } : undefined;
}

function tableRows(rows: TableProps['rows'], sort: TableSort | null) {
  const entries = rows.map((row, index) => ({ row, index }));
  if (!sort) return entries;

  const cells = rows.map((row) => row[sort.column] ?? '');
  const numbers = cells.map(parseNumericCell);
  const first = numbers[0];
  // 同一列的数值按共同的单位或前缀比较，条目名称按自然顺序比较。
  const numeric = first && numbers.every((number) => number?.prefix === first.prefix && number.unit === first.unit);
  const direction = sort.direction === 'ascending' ? 1 : -1;
  return entries.sort((left, right) => {
    const comparison = numeric
      ? numbers[left.index]!.value - numbers[right.index]!.value
      : tableCollator.compare(cells[left.index], cells[right.index]);
    return direction * comparison || left.index - right.index;
  });
}

export function Table({
  caption, columns, rows, density, striped, align, columnAligns, emphasisColumn, sortable, radius, border, verticalAlign,
}: TableProps) {
  const [sort, setSort] = useState<TableSort | null>(null);
  const activeSort = sortable && sort && columns[sort.column] === sort.label ? sort : null;

  function sortBy(column: number) {
    setSort((current) => {
      const label = columns[column];
      if (current?.column !== column || current.label !== label) return { column, label, direction: 'ascending' };
      return current.direction === 'ascending' ? { column, label, direction: 'descending' } : null;
    });
  }

  return (
    <div className="iui-table-scroll" role="region" aria-label={caption} tabIndex={0} data-radius={radius} data-border={border}>
      {sortable && (
        <span className="iui-table-sort-status" role="status">
          {activeSort ? `已按${activeSort.label}${activeSort.direction === 'ascending' ? '升序' : '降序'}排列` : '当前按原始顺序排列'}
        </span>
      )}
      <table className="iui-table" data-density={density} data-striped={striped} data-align={align} data-vertical-align={verticalAlign}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column, index) => {
              const direction = activeSort?.column === index ? activeSort.direction : undefined;
              const Glyph = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowDownUp;
              return (
                <th key={index} scope="col" aria-sort={direction} data-align={columnAligns?.[index] ?? align} data-emphasis={index === emphasisColumn}>
                  {sortable ? (
                    <button className="iui-table-sort" type="button" onClick={() => sortBy(index)}>
                      <span>{column}</span><Glyph aria-hidden="true" focusable="false" />
                    </button>
                  ) : column}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {tableRows(rows, activeSort).map(({ row, index }) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} data-align={columnAligns?.[column] ?? align} data-emphasis={column === emphasisColumn}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
