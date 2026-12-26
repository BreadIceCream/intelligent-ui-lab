import type { UINode } from '@iui/protocol';
import {
  AlignLeft,
  Box,
  BrainCircuit,
  CalendarDays,
  ChartColumn,
  ChartLine,
  ChartPie,
  ChefHat,
  ChevronDown,
  CircleDot,
  CircleUserRound,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  FlaskConical,
  GalleryHorizontal,
  Gauge,
  Grid2X2,
  Hash,
  Heading,
  ImageIcon,
  Images,
  LayoutTemplate,
  ListOrdered,
  MapPinned,
  Pilcrow,
  Plane,
  PlayCircle,
  Radio,
  RectangleHorizontal,
  Search,
  SeparatorHorizontal,
  Shapes,
  Sigma,
  SlidersHorizontal,
  SquareCheck,
  SquareChevronDown,
  SquarePlus,
  Table2,
  Tag,
  TextCursorInput,
  Thermometer,
  ToggleLeft,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { customPrimitive, primitives } from '../../../../fixtures/primitives';
import recipe from '../../../../fixtures/recipe.json';
import temperature from '../../../../fixtures/temperature.json';
import trip from '../../../../fixtures/trip.json';

const exampleGroup = '组合示例';
type NodeType = UINode['type'];

export interface Sample {
  id: string;
  label: string;
  category: string;
  icon: LucideIcon;
  tree: unknown;
  customTree?: unknown;
  intro?: { title: string; description: string };
}

export const defaultSample: Sample = {
  id: 'recipe',
  label: '食谱配方',
  category: exampleGroup,
  icon: ChefHat,
  tree: recipe,
};

const examples: Sample[] = [
  defaultSample,
  { id: 'temperature', label: '温度调节', category: exampleGroup, icon: Thermometer, tree: temperature },
  { id: 'trip', label: '出行预算', category: exampleGroup, icon: Plane, tree: trip },
];

const componentDetails = {
  Box: { icon: Box, title: '纵向容器', description: '按顺序堆叠子节点，可用 padding 与 gap 调整间距。' },
  Row: { icon: Columns2, title: '横向布局', description: '并排排列子节点，适合将名称和读数放在同一行。' },
  Grid: { icon: Grid2X2, title: '响应式网格', description: '并列展示多组内容，在空间不足时换成单列。' },
  Heading: { icon: Heading, title: '标题', description: '用 content 设置正文或分组的标题。' },
  Text: { icon: AlignLeft, title: '纯文本', description: '用 content 修改文字，用 color 设置文字层次。' },
  Markdown: { icon: FileText, title: 'Markdown 文档', description: '在 content 中编写标题、列表与围栏代码块。' },
  Divider: { icon: SeparatorHorizontal, title: '分隔线', description: '用于分开相邻内容，宽度跟随父容器。' },
  Value: { icon: Hash, title: '数值读数', description: '可设置数值、单位和小数位，也可绑定同一棵树中的数值输入。' },
  Progress: { icon: Gauge, title: '进度条', description: '用 value 设置 0 到 100 的进度。' },
  Slider: { icon: SlidersHorizontal, title: '滑块', description: '可设置初始值与范围，拖动或按方向键会产生数值事件。' },
  Button: { icon: RectangleHorizontal, title: '按钮', description: '点击或按 Enter 触发事件，可在检查器查看结果。' },
  Input: { icon: TextCursorInput, title: '文本输入框', description: '输入文字会产生字符串事件，可编辑初始值与占位提示。' },
  Checkbox: { icon: SquareCheck, title: '复选框', description: '勾选和取消分别产生 true 与 false。' },
  Select: { icon: ChevronDown, title: '下拉选择器', description: '从浮层中选择一项，确认后产生字符串事件。' },
  Card: { icon: LayoutTemplate, title: '卡片', description: '用边框归纳一组相关内容，可用 padding 与 gap 调整间距。' },
  List: { icon: ListOrdered, title: '列表', description: '将每个子节点作为一项，使用 ordered 切换编号。' },
  Disclosure: { icon: SquareChevronDown, title: '折叠面板', description: '展开标题以查看内容，可用 defaultOpen 设置默认状态。' },
  Show: { icon: Eye, title: '条件显示', description: '将 when 设为 false 可隐藏下方卡片，设回 true 可再次显示。' },
  Carousel: { icon: Images, title: '横向轮播', description: '横向浏览图文卡片，可用 columns 和 gap 调整可见项数量与间距。' },
  Image: { icon: ImageIcon, title: '图片', description: '选用已注册的本地图片并提供替代文本，可调整宽高比。' },
  Icon: { icon: Shapes, title: '图标', description: '用 name 选择内置图标，label 提供可访问名称，tile 添加底板。' },
  Avatar: { icon: CircleUserRound, title: '头像', description: '用 name 指定人员名称，头像显示对应的姓名缩写。' },
  Badge: { icon: Tag, title: '徽标', description: '用简短文本标示状态，可编辑 tone 切换语义色。' },
  CodeBlock: { icon: FileCode2, title: '代码块', description: '按原样显示 code 中的文字，可通过 language 标注语言。' },
  Formula: { icon: Sigma, title: '数学公式', description: '用 expression 编写 LaTeX 公式，可通过 inline 切换行内样式。' },
  Table: { icon: Table2, title: '表格', description: '可分别设置列对齐方式，并强调一列重要数据。' },
  BarChart: { icon: ChartColumn, title: '柱状图', description: '比较各类别的数值，可编辑标签、数值和单位。' },
  LineChart: { icon: ChartLine, title: '折线图', description: '悬停或用键盘聚焦数据点，同时查看两个系列的读数。' },
  DonutChart: { icon: ChartPie, title: '环形图', description: '比较各类成本和合计。为零的类别仍保留在图例中。' },
  Diagram: { icon: Workflow, title: '流程图', description: '用 levels 分层排列节点，用 edges 连接各执行步骤。' },
  GeoMap: { icon: MapPinned, title: '地理点位', description: '用经纬度标记地点，并在地图下方查看坐标。' },
  Switch: { icon: ToggleLeft, title: '开关', description: '开启或关闭功能时产生布尔事件。' },
  Textarea: { icon: Pilcrow, title: '多行文本框', description: '输入多行文字，事件会携带当前完整文本。' },
  RadioGroup: { icon: CircleDot, title: '单选组', description: '在 options 中选择一项，选择后产生字符串事件。' },
  SegmentedControl: { icon: GalleryHorizontal, title: '分段控件', description: '并排展示少量选项，用于切换当前选择。' },
  Stepper: { icon: SquarePlus, title: '步进器', description: '点击加减按钮逐步改变数值，到达边界后无法继续操作。' },
  DatePicker: { icon: CalendarDays, title: '日期选择器', description: '选择范围内的一天，检查器会记录 YYYY-MM-DD 格式的输入事件。' },
  CopyButton: { icon: Copy, title: '复制按钮', description: '点击按钮将 text 复制到剪贴板，可在源码中修改待复制的文本。' },
  Link: { icon: ExternalLink, title: '外部链接', description: '链接展示目标主机，激活后在新窗口打开 HTTPS 页面。' },
} satisfies Record<NodeType, { icon: LucideIcon; title: string; description: string }>;

const componentGroups = {
  布局与容器: ['Box', 'Row', 'Grid', 'Card', 'List', 'Disclosure', 'Show', 'Carousel', 'Divider'],
  内容与媒体: ['Heading', 'Text', 'Markdown', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Formula'],
  数据展示: ['Value', 'Progress', 'Table', 'BarChart', 'LineChart', 'DonutChart', 'Diagram', 'GeoMap'],
  输入与操作: ['Button', 'Slider', 'Stepper', 'Input', 'Textarea', 'Checkbox', 'Switch', 'Select', 'RadioGroup', 'SegmentedControl', 'DatePicker', 'CopyButton', 'Link'],
} satisfies Record<string, NodeType[]>;

const groups = [
  { label: exampleGroup, samples: examples },
  ...Object.entries(componentGroups).map(([label, types]) => ({
    label,
    samples: types.map((type): Sample => {
      const { icon, ...intro } = componentDetails[type];
      return { id: type, label: type, category: label, icon, tree: primitives[type], customTree: customPrimitive(type), intro };
    }),
  })),
];

export function SampleDirectory({ sample, open, onSelect, onClose }: {
  sample: Sample;
  open: boolean;
  onSelect: (sample: Sample) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const directory = useRef<HTMLElement>(null);

  useEffect(() => {
    const navigation = directory.current;
    if (!open || !navigation) return;

    const selected = navigation.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!selected) {
      search.current?.focus({ preventScroll: true });
      return;
    }

    selected.focus({ preventScroll: true });
    const viewport = navigation.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.top < viewport.top) navigation.scrollTop += item.top - viewport.top;
    else if (item.bottom > viewport.bottom) navigation.scrollTop += item.bottom - viewport.bottom;
  }, [open]);

  const text = query.trim().toLowerCase();
  const showRuntime = ['程序回放', 'runtime'].some((name) => name.includes(text));
  const showStream = ['流式回放', 'stream', 'sse'].some((name) => name.includes(text));
  const showModel = ['模型实验', 'model'].some((name) => name.includes(text));
  const showLab = ['实验评估', 'lab'].some((name) => name.includes(text));
  const matches = groups.map((group) => ({
    ...group,
    samples: group.samples.filter((item) => [item.label, item.intro?.title]
      .some((name) => name?.toLowerCase().includes(text))),
  })).filter((group) => group.samples.length > 0 || (showLab && group.label === exampleGroup));

  function clearSearch() {
    setQuery('');
    search.current?.focus({ preventScroll: true });
  }

  return (
    <aside className="catalog" id="component-directory" data-open={open} onKeyDown={(event) => {
      if (open && event.key === 'Escape') onClose();
    }}>
      <div className="catalog__search">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          aria-label="查找组件"
          placeholder="搜索目录"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button className="catalog__clear" type="button" aria-label="清除搜索" onClick={clearSearch}>
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      <nav className="catalog__navigation" aria-label="组件目录" ref={directory}>
        {showRuntime && (
          <a className="catalog__entry catalog__runtime" href="#runtime" onClick={onClose}>
            <PlayCircle size={16} strokeWidth={1.75} aria-hidden="true" />
            程序回放
          </a>
        )}
        {showStream && (
          <a className="catalog__entry catalog__runtime" href="#stream" onClick={onClose}>
            <Radio size={16} strokeWidth={1.75} aria-hidden="true" />
            流式回放
          </a>
        )}
        {showModel && (
          <a className="catalog__entry catalog__runtime" href="#model" onClick={onClose}>
            <BrainCircuit size={16} strokeWidth={1.75} aria-hidden="true" />
            模型实验
          </a>
        )}
        {!showRuntime && !showStream && !showModel && matches.length === 0 && (
          <p className="catalog__empty" role="status">未找到匹配的样本或组件。</p>
        )}
        {matches.map((group) => (
          <section className="catalog__group" key={group.label}>
            <h2>{group.label}</h2>
            <ul>
              {group.samples.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      className="catalog__entry"
                      type="button"
                      aria-pressed={sample.id === item.id}
                      onClick={() => onSelect(item)}
                    >
                      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                      {item.label}
                    </button>
                  </li>
                );
              })}
              {showLab && group.label === exampleGroup && (
                <li>
                  <a className="catalog__entry" href="#lab" onClick={onClose}>
                    <FlaskConical size={16} strokeWidth={1.75} aria-hidden="true" />
                    实验评估
                  </a>
                </li>
              )}
            </ul>
          </section>
        ))}
      </nav>
    </aside>
  );
}
