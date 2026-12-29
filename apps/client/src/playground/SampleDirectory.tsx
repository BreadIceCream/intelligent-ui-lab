import labMark from '../lab-mark.svg';
import type { UINode } from '@iui/protocol';
import {
  AlignLeft,
  Box,
  BrainCircuit,
  CalendarDays,
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartPie,
  ChartScatter,
  ChefHat,
  ChevronDown,
  CircleDot,
  CircleUserRound,
  Coffee,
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
  LoaderCircle,
  MapPinned,
  MessageCircleQuestionMark,
  PanelTop,
  Pilcrow,
  Plane,
  PlayCircle,
  Radio,
  RectangleHorizontal,
  Rows3,
  Scan,
  Search,
  SeparatorHorizontal,
  Settings,
  Shapes,
  Sigma,
  SlidersHorizontal,
  Space,
  SquareCheck,
  SquareChevronDown,
  SquareDashed,
  SquarePlus,
  Table2,
  Tag,
  TextCursorInput,
  Thermometer,
  ToggleLeft,
  TriangleAlert,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { brewExperiment } from '../../../../fixtures/brew-experiment';
import coffeeFestival from '../../../../fixtures/coffee-festival.json';
import evaluation from '../../../../fixtures/evaluation.json';
import { customPrimitive, primitives } from '../../../../fixtures/primitives';
import recipe from '../../../../fixtures/recipe.json';
import temperature from '../../../../fixtures/temperature.json';
import trip from '../../../../fixtures/trip.json';

const exampleGroup = '组合示例';
type NodeType = UINode['type'];

export type Sample = {
  id: string;
  label: string;
  category: string;
  icon: LucideIcon;
  link?: `#${string}`;
  intro?: { title: string; description: string };
} & (
  | { tree: unknown; customTree?: unknown; program?: never }
  | { program: object; tree?: never; customTree?: never }
);

export const defaultSample: Sample = {
  id: 'recipe',
  label: '食谱配方',
  category: exampleGroup,
  icon: ChefHat,
  tree: recipe,
};

export const evaluationSample: Sample = {
  id: 'evaluation',
  label: '实验评估',
  category: exampleGroup,
  icon: FlaskConical,
  link: '#lab',
  program: evaluation,
};

export const coffeeFestivalSample: Sample = {
  id: 'coffee-festival',
  label: '山野咖啡节运营工作台',
  category: exampleGroup,
  icon: Coffee,
  link: '#coffee-festival',
  program: coffeeFestival,
};

const examples: Sample[] = [
  defaultSample,
  { id: 'temperature', label: '温度调节', category: exampleGroup, icon: Thermometer, tree: temperature },
  { id: 'trip', label: '出行预算', category: exampleGroup, icon: Plane, tree: trip },
  { id: 'brew-experiment', label: '手冲实验筛选', category: exampleGroup, icon: FlaskConical, program: brewExperiment },
  coffeeFestivalSample,
  evaluationSample,
];

const componentDetails = {
  Box: { icon: Box, title: '纵向容器', description: '按顺序堆叠子节点，可用 padding 与 gap 调整间距。' },
  Row: { icon: Columns2, title: '横向布局', description: '并排排列子节点，适合将名称和读数放在同一行。' },
  Grid: { icon: Grid2X2, title: '响应式网格', description: '并列展示多组内容，在空间不足时换成单列。' },
  Heading: { icon: Heading, title: '标题', description: '用 content 设置正文或分组的标题。' },
  Text: { icon: AlignLeft, title: '纯文本', description: '用 color 设置文字层次，包括强调、成功和警告三种语义色。' },
  Markdown: { icon: FileText, title: 'Markdown 文档', description: '在 content 中编写标题、列表与围栏代码块。' },
  Divider: { icon: SeparatorHorizontal, title: '分隔线', description: '用于分开相邻内容，宽度跟随父容器。' },
  Value: { icon: Hash, title: '数值读数', description: '可设置数值、单位和小数位，也可绑定同一棵树中的数值输入。' },
  Progress: { icon: Gauge, title: '进度条', description: '用 value 设置 0 到 100 的进度。' },
  Slider: { icon: SlidersHorizontal, title: '滑块', description: '可设置初始值与范围，拖动或按方向键会产生数值事件。' },
  Button: { icon: RectangleHorizontal, title: '按钮', description: '点击或按 Enter 触发事件，可在检查器查看结果。' },
  Input: { icon: TextCursorInput, title: '文本输入框', description: '输入文字会产生字符串事件，可编辑初始值与占位提示。' },
  Checkbox: { icon: SquareCheck, title: '复选框', description: '勾选和取消分别产生 true 与 false。' },
  Select: { icon: ChevronDown, title: '下拉选择器', description: '确认后提交选项的字符串值。选项记录的 label 可与提交值分开设置。' },
  Card: { icon: LayoutTemplate, title: '卡片', description: '用边框归纳一组相关内容，可用 padding 与 gap 调整间距。' },
  List: { icon: ListOrdered, title: '列表', description: '将每个子节点作为一项，使用 ordered 切换编号。' },
  Disclosure: { icon: SquareChevronDown, title: '折叠面板', description: '展开标题以查看内容，可用 defaultOpen 设置默认状态。' },
  Show: { icon: Eye, title: '条件显示', description: '将 when 设为 false 可隐藏下方卡片，设回 true 可再次显示。' },
  Carousel: { icon: Images, title: '横向轮播', description: '横向浏览图文卡片，可用 columns 和 gap 调整可见项数量与间距。' },
  Image: { icon: ImageIcon, title: '图片', description: '选用已注册的本地图片并提供替代文本。自定义预设启用延迟加载。' },
  Icon: { icon: Shapes, title: '图标', description: '用 name 选择内置图标，label 提供可访问名称，tile 添加底板。' },
  Avatar: { icon: CircleUserRound, title: '头像', description: '用 name 指定人员名称，头像显示对应的姓名缩写。' },
  Badge: { icon: Tag, title: '徽标', description: '用简短文本标示状态，可编辑 tone 切换语义色。' },
  CodeBlock: { icon: FileCode2, title: '代码块', description: '按原样显示 code 中的文字，可通过 language 标注语言。' },
  Formula: { icon: Sigma, title: '数学公式', description: '用 expression 编写 LaTeX 公式，可通过 inline 切换行内样式。' },
  Table: { icon: Table2, title: '表格', description: '自定义预设支持排序。重复点击或按回车操作同一列标题可恢复原序。' },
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
  Stack: { icon: Rows3, title: '堆叠布局', description: '排列同组内容。切换自定义预设可查看横向排列与换行。' },
  Spacer: { icon: Space, title: '弹性留白', description: '在下面两项之间查看固定留白和横向弹性留白。' },
  ScrollArea: { icon: ListOrdered, title: '滚动区域', description: '在区域内滚动或按方向键，查看其余杯测记录。' },
  AspectRatio: { icon: Scan, title: '宽高比容器', description: '同一张图片可以放进宽屏或方形容器。' },
  NumberInput: { icon: Hash, title: '数字输入框', description: '直接输入重量，或用方向键微调。自定义预设以 0.5 克为步长。' },
  RangeSlider: { icon: SlidersHorizontal, title: '区间滑块', description: '分别调整最低与最高水温，检查器会显示由两个数值组成的区间。' },
  Combobox: { icon: Search, title: '可搜索的单选框', description: '输入产区名称进行筛选，选中后提交产区标识。' },
  MultiSelect: { icon: SquareCheck, title: '多选框', description: '选择或取消多个杯测风味，检查器会显示当前全部选项的标识。' },
  Tabs: { icon: Columns2, title: '标签页', description: '点击或使用方向键在两份清单之间切换。' },
  Tooltip: { icon: MessageCircleQuestionMark, title: '提示气泡', description: '悬停或聚焦按钮查看释义，按 Esc 关闭。' },
  Popover: { icon: PanelTop, title: '浮层', description: '打开按钮阅读配方来源，也可以在浮层中复制配方。' },
  Dialog: { icon: LayoutTemplate, title: '对话框', description: '打开实验记录后使用 Tab 键浏览，按 Esc 关闭。' },
  Spinner: { icon: LoaderCircle, title: '加载指示器', description: '用于等待时间未知的任务，搭配可读的状态说明。' },
  Skeleton: { icon: SquareDashed, title: '骨架屏', description: '为即将载入的书摘预留位置。自定义预设有四行静态占位。' },
  Alert: { icon: TriangleAlert, title: '提示消息', description: '同一条消息可以作为普通提示，也可以用警告色突出。' },
  AreaChart: { icon: ChartArea, title: '面积图', description: '展示累计注水量，可在图表数据中核对各阶段读数。' },
  ScatterChart: { icon: ChartScatter, title: '散点图', description: '同时查看用时与解决率的偏差，两条坐标轴都支持负值。' },
} satisfies Record<NodeType, { icon: LucideIcon; title: string; description: string }>;

const componentGroups = {
  布局与容器: ['Box', 'Row', 'Grid', 'Stack', 'Spacer', 'ScrollArea', 'AspectRatio', 'Card', 'List', 'Disclosure', 'Tabs', 'Show', 'Carousel', 'Divider'],
  内容与媒体: ['Heading', 'Text', 'Markdown', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Formula'],
  数据展示: ['Value', 'Progress', 'Table', 'BarChart', 'LineChart', 'AreaChart', 'ScatterChart', 'DonutChart', 'Diagram', 'GeoMap'],
  输入与操作: ['Button', 'Slider', 'RangeSlider', 'Stepper', 'NumberInput', 'Input', 'Textarea', 'Checkbox', 'Switch', 'Select', 'Combobox', 'MultiSelect', 'RadioGroup', 'SegmentedControl', 'DatePicker', 'CopyButton', 'Link'],
  反馈与浮层: ['Tooltip', 'Popover', 'Dialog', 'Spinner', 'Skeleton', 'Alert'],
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

export function SampleDirectory({ sample, route, open, themeToggle, onSelect, onNavigate, onClose, onSettings }: {
  sample: Sample;
  route: string;
  open: boolean;
  themeToggle: ReactNode;
  onSelect: (sample: Sample) => void;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void;
  onClose: () => void;
  onSettings: () => void;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const directory = useRef<HTMLElement>(null);
  const wasOpen = useRef(open);

  useEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    const navigation = directory.current;
    if (!opened || !navigation) return;

    const selected = navigation.querySelector<HTMLElement>('[aria-current="page"], button[aria-pressed="true"]');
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
  const matches = groups.map((group) => ({
    ...group,
    samples: group.samples.filter((item) => [item.label, item.intro?.title, item.link?.slice(1)]
      .some((name) => name?.toLowerCase().includes(text))),
  })).filter((group) => group.samples.length > 0);

  function clearSearch() {
    setQuery('');
    search.current?.focus({ preventScroll: true });
  }

  return (
    <aside className="catalog" id="component-directory" data-open={open} inert={!open} aria-hidden={!open} onKeyDown={(event) => {
      if (open && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    }}>
      <div className="catalog__brand">
        <img src={labMark} width={26} height={26} alt="" />
        <span>Intelligent UI Lab</span>
      </div>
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
        {showModel && (
          <section className="catalog__model" aria-label="模型实验入口">
            <a className="catalog__entry" href="#model" aria-current={route === '#model' ? 'page' : undefined} onClick={onNavigate}>
              <BrainCircuit size={16} strokeWidth={1.75} aria-hidden="true" />
              模型实验
            </a>
          </section>
        )}
        {showRuntime && (
          <a className="catalog__entry catalog__runtime" href="#runtime" aria-current={route === '#runtime' ? 'page' : undefined} onClick={onNavigate}>
            <PlayCircle size={16} strokeWidth={1.75} aria-hidden="true" />
            程序回放
          </a>
        )}
        {showStream && (
          <a className="catalog__entry catalog__runtime" href="#stream" aria-current={route === '#stream' ? 'page' : undefined} onClick={onNavigate}>
            <Radio size={16} strokeWidth={1.75} aria-hidden="true" />
            流式回放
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
                    {item.link ? (
                      <a className="catalog__entry" href={item.link} aria-current={route === item.link ? 'page' : undefined} onClick={onNavigate}>
                        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                        {item.label}
                      </a>
                    ) : (
                      <button className="catalog__entry" type="button" aria-pressed={route === '#components' && sample.id === item.id}
                        onClick={() => onSelect(item)}>
                        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                        {item.label}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>
      <div className="catalog__footer">
        <button className="catalog__entry catalog__settings" type="button" aria-haspopup="dialog" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onSettings();
        }}>
          <Settings size={16} strokeWidth={1.75} aria-hidden="true" />
          设置
        </button>
        {themeToggle}
      </div>
    </aside>
  );
}
