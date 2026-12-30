import type { UINode } from '../packages/protocol/src/index';
import markdown from './markdown.json';

const readinessCard = {
  id: 'show-readiness',
  type: 'Card',
  props: { gap: 'sm' },
  children: [
    { id: 'show-title', type: 'Heading', props: { content: '准备就绪', level: 3 } },
    { id: 'show-description', type: 'Text', props: { content: '数据集和评估配置已就绪，可以开始实验。', color: 'secondary' } },
  ],
};

const tastingNotes = [
  ['01', '云南 保山 · 水洗', '红茶、杏仁、蜂蜜。冷却后甜感更清楚。'],
  ['02', '埃塞俄比亚 耶加雪菲 · 水洗', '茉莉、柠檬皮、白桃。入口轻盈，尾段清爽。'],
  ['03', '哥伦比亚 蕙兰 · 蜜处理', '橙皮、红糖、太妃糖。温度下降后酸甜更平衡。'],
  ['04', '肯尼亚 涅里 · 水洗', '黑加仑、西柚、乌梅。明亮酸质延续到尾韵。'],
  ['05', '危地马拉 安提瓜 · 水洗', '可可、苹果、黄糖。质地圆润，余味带奶油感。'],
  ['06', '哥斯达黎加 塔拉珠 · 蜜处理', '黄桃、柑橘、花蜜。口感饱满，回甜明显。'],
];

export const primitives = {
  Box: {
    id: 'box',
    type: 'Box',
    props: {},
    children: [
      { id: 'box-title', type: 'Heading', props: { content: '冲煮前的准备' } },
      { id: 'box-description', type: 'Text', props: { content: '称好咖啡豆，准备滤纸和热水。' } },
    ],
  },
  Text: {
    id: 'text',
    type: 'Text',
    props: { content: '咖啡粉完全浸湿后，静置约 30 秒再继续注水。' },
  },
  Markdown: markdown,
  Slider: {
    id: 'slider',
    type: 'Slider',
    props: { label: '冲煮水温', value: 92, unit: '°C', onChange: 'event_brew_temperature' },
  },
  Button: {
    id: 'button',
    type: 'Button',
    props: { label: '添加到清单', onClick: 'event_add_item' },
  },
  Row: {
    id: 'row',
    type: 'Row',
    props: {},
    children: [
      { id: 'row-label', type: 'Text', props: { content: '咖啡粉' } },
      { id: 'row-value', type: 'Value', props: { value: 15, unit: '克' } },
    ],
  },
  Grid: {
    id: 'grid',
    type: 'Grid',
    props: {},
    children: [
      {
        id: 'grid-coffee',
        type: 'Box',
        props: { gap: 'sm' },
        children: [
          { id: 'grid-coffee-title', type: 'Heading', props: { content: '咖啡粉' } },
          { id: 'grid-coffee-amount', type: 'Value', props: { value: 15, unit: '克' } },
        ],
      },
      {
        id: 'grid-water',
        type: 'Box',
        props: { gap: 'sm' },
        children: [
          { id: 'grid-water-title', type: 'Heading', props: { content: '冲煮用水' } },
          { id: 'grid-water-amount', type: 'Value', props: { value: 240, unit: '毫升' } },
        ],
      },
    ],
  },
  Heading: {
    id: 'heading',
    type: 'Heading',
    props: { content: '冲煮参数' },
  },
  Divider: {
    id: 'divider',
    type: 'Divider',
    props: {},
  },
  Progress: {
    id: 'progress',
    type: 'Progress',
    props: { label: '注水进度', value: 60 },
  },
  Input: {
    id: 'input',
    type: 'Input',
    props: { label: '咖啡豆名称', value: '', placeholder: '输入产地或豆名', onChange: 'event_coffee_name' },
  },
  Checkbox: {
    id: 'checkbox',
    type: 'Checkbox',
    props: {
      label: '预先润湿滤纸',
      checked: false,
      description: '用热水润湿滤纸，倒掉滤杯中的水。',
      onChange: 'event_wet_filter',
    },
  },
  Select: {
    id: 'select',
    type: 'Select',
    props: {
      label: '研磨粗细',
      options: [
        { label: '细研磨', value: '细研磨' },
        { label: '中研磨', value: '中研磨' },
        { label: '粗研磨', value: '粗研磨' },
      ],
      value: '中研磨',
      onChange: 'event_grind_size',
    },
  },
  Value: {
    id: 'value',
    type: 'Value',
    props: { value: 16.8, precision: 2 },
  },
  Card: {
    id: 'card',
    type: 'Card',
    props: { title: '海岸手冲' },
    children: [
      {
        id: 'card-description',
        type: 'Text',
        props: { content: '一款适合早晨慢慢喝的浅焙咖啡，带有柑橘和蜂蜜的香气。', color: 'secondary' },
      },
      { id: 'card-badge', type: 'Badge', props: { content: '今日推荐' } },
    ],
  },
  List: {
    id: 'list',
    type: 'List',
    props: { ordered: true },
    children: [
      { id: 'rinse', type: 'Text', props: { content: '润湿滤纸，倒掉滤杯中的热水。' } },
      { id: 'bloom', type: 'Text', props: { content: '注入 45 毫升热水，等待 30 秒。' } },
      { id: 'pour', type: 'Text', props: { content: '缓慢注水，直到总水量达到 240 毫升。' } },
    ],
  },
  Disclosure: {
    id: 'disclosure',
    type: 'Disclosure',
    props: { label: '水温与注水建议' },
    children: [
      {
        id: 'pour-advice',
        type: 'Text',
        props: { content: '从 92°C 开始。若口感偏苦，可以稍微降低水温，或把咖啡粉研磨得粗一些。' },
      },
    ],
  },
  Image: {
    id: 'image',
    type: 'Image',
    props: { asset: 'coast', alt: '海岸线与海面' },
  },
  Icon: {
    id: 'icon',
    type: 'Icon',
    props: { name: 'book', label: '阅读笔记' },
  },
  Avatar: {
    id: 'avatar',
    type: 'Avatar',
    props: { name: '林澄' },
  },
  Badge: {
    id: 'badge',
    type: 'Badge',
    props: { content: '已就绪' },
  },
  CodeBlock: {
    id: 'code-block',
    type: 'CodeBlock',
    props: {
      code: 'const coffeeGrams = 15;\nconst waterMilliliters = coffeeGrams * 16;',
      language: 'javascript',
    },
  },
  Table: {
    id: 'table',
    type: 'Table',
    props: {
      caption: '冲煮配方对照',
      columns: ['冲煮方式', '咖啡粉', '用水量'],
      rows: [['经典手冲', '15 克', '240 毫升'], ['浓郁手冲', '18 克', '250 毫升'], ['冰手冲', '20 克', '200 毫升']],
    },
  },
  BarChart: {
    id: 'bar-chart',
    type: 'BarChart',
    props: {
      label: '不同研磨度的冲煮时间',
      labels: ['细研磨', '中研磨', '粗研磨'],
      values: [200, 165, 135],
      unit: '秒',
    },
  },
  LineChart: {
    id: 'line-chart',
    type: 'LineChart',
    props: {
      label: '版本解决率',
      labels: ['V1', 'V2', 'V3', 'V4', 'V5'],
      seriesName: 'Baseline',
      values: [42, 49, 53, 60, 64],
      compareName: 'Memory Agent',
      compareValues: [48, 58, 67, 73, 81],
      unit: '%',
    },
  },
  Switch: {
    id: 'switch',
    type: 'Switch',
    props: { label: '显示水温提醒', checked: false, onChange: 'event_temperature_reminder' },
  },
  Textarea: {
    id: 'textarea',
    type: 'Textarea',
    props: { label: '冲煮笔记', value: '水温 92°C', placeholder: '记录冲煮时的变化', onChange: 'event_brew_notes' },
  },
  RadioGroup: {
    id: 'radio-group',
    type: 'RadioGroup',
    props: {
      label: '滤纸类型',
      options: [{ label: '漂白滤纸', value: '漂白滤纸' }, { label: '原色滤纸', value: '原色滤纸' }],
      value: '漂白滤纸',
      onChange: 'event_filter_paper',
    },
  },
  SegmentedControl: {
    id: 'segmented-control',
    type: 'SegmentedControl',
    props: {
      label: '冲煮方式',
      options: [{ label: '热饮', value: '热饮' }, { label: '冰饮', value: '冰饮' }],
      value: '热饮',
      onChange: 'event_brew_style',
    },
  },
  Stepper: {
    id: 'stepper',
    type: 'Stepper',
    props: { label: '冲煮杯数', value: 2, min: 1, max: 4, onChange: 'event_brew_cups' },
  },
  DatePicker: {
    id: 'date-picker',
    type: 'DatePicker',
    props: {
      label: '计划执行日期',
      value: '2026-12-26',
      min: '2026-12-01',
      max: '2027-01-31',
      onChange: 'event_execution_date',
    },
  },
  CopyButton: {
    id: 'copy-button',
    type: 'CopyButton',
    props: {
      label: '复制实验配置',
      text: '{\n  "dataset": "SWE-bench Verified",\n  "tasks": 100,\n  "workers": 4\n}',
    },
  },
  Link: {
    id: 'link',
    type: 'Link',
    props: { label: '查看评估项目', href: 'https://github.com/SWE-bench/SWE-bench' },
  },
  Show: {
    id: 'show',
    type: 'Show',
    props: { when: true },
    children: [readinessCard],
  },
  Carousel: {
    id: 'carousel',
    type: 'Carousel',
    props: { label: '周末路线导览' },
    children: [
      {
        id: 'carousel-alpine',
        type: 'Box',
        props: { gap: 'sm' },
        children: [
          { id: 'carousel-alpine-image', type: 'Image', props: { asset: 'alpine', alt: '晨光照亮雪山，倒映在平静的湖面上' } },
          { id: 'carousel-alpine-title', type: 'Heading', props: { content: '山湖晨间步道', level: 3 } },
          { id: 'carousel-alpine-description', type: 'Text', props: { content: '从湖畔出发，沿途看雪山倒影。', color: 'secondary' } },
        ],
      },
      {
        id: 'carousel-coast',
        type: 'Box',
        props: { gap: 'sm' },
        children: [
          { id: 'carousel-coast-image', type: 'Image', props: { asset: 'coast', alt: '红白灯塔立在伸向海面的岩岬上' } },
          { id: 'carousel-coast-title', type: 'Heading', props: { content: '海岬灯塔步道', level: 3 } },
          { id: 'carousel-coast-description', type: 'Text', props: { content: '傍晚沿海岬走到灯塔，俯瞰海湾。', color: 'secondary' } },
        ],
      },
      {
        id: 'carousel-checklist',
        type: 'Card',
        props: { surface: 'subtle', gap: 'sm', border: false },
        children: [
          { id: 'carousel-checklist-icon', type: 'Icon', props: { name: 'check', label: '清单', tile: true } },
          { id: 'carousel-checklist-title', type: 'Heading', props: { content: '出发前检查', level: 3 } },
          { id: 'carousel-checklist-description', type: 'Text', props: { content: '带上饮用水、防风外套和离线地图。', color: 'secondary' } },
        ],
      },
    ],
  },
  Formula: {
    id: 'formula',
    type: 'Formula',
    props: { expression: String.raw`\operatorname{Recall@}k = \frac{\lvert R \cap S_k \rvert}{\lvert R \rvert}` },
  },
  DonutChart: {
    id: 'donut-chart',
    type: 'DonutChart',
    props: {
      label: '实验成本构成',
      labels: ['Agent 基础成本', 'Repository Memory', 'Reranking', 'Verification'],
      values: [45.6, 3.44, 5.68, 0],
      unit: '美元',
    },
  },
  Diagram: {
    id: 'diagram',
    type: 'Diagram',
    props: {
      label: '实验执行架构',
      levels: [['任务描述'], ['评估 Agent'], ['检索记忆', '搜索代码', '重排结果'], ['输出报告']],
      edges: [
        ['任务描述', '评估 Agent'],
        ['评估 Agent', '检索记忆'],
        ['评估 Agent', '搜索代码'],
        ['评估 Agent', '重排结果'],
        ['检索记忆', '输出报告'],
        ['搜索代码', '输出报告'],
        ['重排结果', '输出报告'],
      ],
    },
  },
  GeoMap: {
    id: 'geo-map',
    type: 'GeoMap',
    props: {
      label: '跨洲评估节点',
      labels: ['旧金山', '东京'],
      latitudes: [37.77, 35.68],
      longitudes: [-122.42, 139.69],
    },
  },
  Stack: {
    id: 'stack',
    type: 'Stack',
    props: {},
    children: [
      { id: 'stack-prep', type: 'Badge', props: { content: '备料', tone: 'neutral' } },
      { id: 'stack-bloom', type: 'Badge', props: { content: '闷蒸 30 秒', tone: 'info' } },
      { id: 'stack-pour', type: 'Badge', props: { content: '注水 240 毫升', tone: 'success' } },
    ],
  },
  Spacer: {
    id: 'spacer',
    type: 'Spacer',
    props: {},
  },
  ScrollArea: {
    id: 'scroll-area',
    type: 'ScrollArea',
    props: { label: '杯测记录' },
    children: tastingNotes.map(([id, name, notes]) => ({
      id: `tasting-${id}`,
      type: 'Box',
      props: { gap: 'sm', padding: 'md' },
      children: [
        { id: `tasting-${id}-title`, type: 'Heading', props: { content: name, level: 3 } },
        { id: `tasting-${id}-notes`, type: 'Text', props: { content: notes, color: 'secondary' } },
        { id: `tasting-${id}-rule`, type: 'Divider', props: {} },
      ],
    })),
  },
  AspectRatio: {
    id: 'aspect-ratio',
    type: 'AspectRatio',
    props: {},
    children: [
      { id: 'aspect-alpine', type: 'Image', props: { asset: 'alpine', alt: '阿尔卑斯山和晨光下的湖泊' } },
    ],
  },
  NumberInput: {
    id: 'number-input',
    type: 'NumberInput',
    props: { label: '咖啡粉重量', value: 15, min: 8, max: 30, unit: '克', onChange: 'event_coffee_grams' },
  },
  RangeSlider: {
    id: 'range-slider',
    type: 'RangeSlider',
    props: { label: '冲煮水温区间', value: [90, 96], min: 80, max: 100, unit: '°C', onChange: 'event_temperature_range' },
  },
  Combobox: {
    id: 'combobox',
    type: 'Combobox',
    props: {
      label: '咖啡豆产区',
      options: [
        { label: '云南 保山', value: 'baoshan' }, { label: '埃塞俄比亚 耶加雪菲', value: 'yirgacheffe' },
        { label: '哥伦比亚 蕙兰', value: 'huila' }, { label: '肯尼亚 涅里', value: 'nyeri' },
      ],
      value: 'baoshan',
      onChange: 'event_origin',
    },
  },
  MultiSelect: {
    id: 'multi-select',
    type: 'MultiSelect',
    props: {
      label: '杯测风味',
      options: [
        { label: '柑橘', value: 'citrus' }, { label: '红茶', value: 'black-tea' },
        { label: '蜂蜜', value: 'honey' }, { label: '可可', value: 'cocoa' },
      ],
      value: [],
      onChange: 'event_flavor_notes',
    },
  },
  Tabs: {
    id: 'tabs',
    type: 'Tabs',
    props: {
      label: '阅读清单',
      options: [{ label: '正在读', value: 'reading' }, { label: '待读', value: 'queued' }],
      value: 'reading',
      onChange: 'event_reading_tab',
    },
    children: [
      {
        id: 'tabs-reading', type: 'Box', props: { gap: 'sm' }, children: [
          { id: 'tabs-reading-title', type: 'Heading', props: { content: '《看不见的城市》', level: 3 } },
          { id: 'tabs-reading-note', type: 'Text', props: { content: '伊塔洛·卡尔维诺 · 读到「城市与记忆」', color: 'secondary' } },
        ],
      },
      {
        id: 'tabs-queued', type: 'Box', props: { gap: 'sm' }, children: [
          { id: 'tabs-queued-title', type: 'Heading', props: { content: '《海边的房间》', level: 3 } },
          { id: 'tabs-queued-note', type: 'Text', props: { content: '黄丽群 · 下一次读书会讨论', color: 'secondary' } },
        ],
      },
    ],
  },
  Tooltip: {
    id: 'tooltip',
    type: 'Tooltip',
    props: { label: '什么是闷蒸？', content: '少量热水浸湿咖啡粉，让烘焙残留的气体先释放出来。' },
  },
  Popover: {
    id: 'popover',
    type: 'Popover',
    props: { label: '查看配方来源' },
    children: [
      { id: 'popover-record', type: 'Text', props: { content: '来自 12 月 12 日手冲实验。浅焙、15 克咖啡粉，使用 240 毫升软水。' } },
      { id: 'popover-copy', type: 'CopyButton', props: { label: '复制配方', text: '浅焙咖啡粉 15 g · 水 240 mL · 92°C' } },
    ],
  },
  Dialog: {
    id: 'dialog',
    type: 'Dialog',
    props: { label: '查阅实验记录', title: '12 月 12 日 · 手冲杯测' },
    children: [
      { id: 'dialog-details', type: 'Text', props: { content: '水温 92°C，分三段注水，共用时 2 分 45 秒。' } },
      { id: 'dialog-result', type: 'Text', props: { content: '杯测记录：蜂蜜与杏仁的香气，入口甜感清晰。', color: 'success' } },
    ],
  },
  Spinner: {
    id: 'spinner',
    type: 'Spinner',
    props: { label: '正在读取杯测记录' },
  },
  Skeleton: {
    id: 'skeleton',
    type: 'Skeleton',
    props: { label: '正在读取书摘' },
  },
  Alert: {
    id: 'alert',
    type: 'Alert',
    props: { content: '温度计尚未校准。先对照冰水和沸水的读数，再记录实验温度。' },
  },
  AreaChart: {
    id: 'area-chart',
    type: 'AreaChart',
    props: {
      label: '手冲各阶段的累计注水',
      labels: ['开始', '30 秒', '1 分', '1 分 30 秒', '2 分', '2 分 30 秒'],
      values: [0, 45, 100, 155, 205, 240],
      unit: '毫升',
    },
  },
  ScatterChart: {
    id: 'scatter-chart',
    type: 'ScatterChart',
    props: {
      label: '实验运行偏差',
      labels: ['基线 A', '基线 B', '检索 A', '检索 B', '缓存 A', '缓存 B'],
      xValues: [-8, 2, -3, 7, -15, -10],
      yValues: [-2, 2, 5, 8, 1, 6],
      xLabel: '用时差（秒）',
      yLabel: '解决率差（百分点）',
    },
  },
} satisfies Record<UINode['type'], unknown>;

export const customPrimitiveProps = {
  Box: { padding: 'lg', gap: 'lg', align: 'center', radius: 'lg', surface: 'warning', border: true, paddingX: 'xl', paddingY: 'md' },
  Row: { padding: 'lg', gap: 'lg', align: 'center', justify: 'center', wrap: true, columnGap: 'xl', rowGap: 'xs' },
  Grid: { padding: 'lg', gap: 'lg', columns: 1, rowGap: 'xl' },
  Card: { padding: 'lg', gap: 'lg', align: 'center', radius: 'sm', surface: 'subtle', border: false, paddingY: 'md' },
  List: { density: 'compact', marker: 'none', gap: 'md' },
  Disclosure: { variant: 'card', size: 'lg', radius: 'xl' },
  Divider: { variant: 'dashed', weight: 'thick' },
  Heading: { level: 1, align: 'center', color: 'accent', weight: 'bold' },
  Text: { size: 'lg', weight: 'semibold', align: 'center', color: 'accent', italic: true, decoration: 'underline' },
  Markdown: { density: 'compact' },
  Image: { radius: 'lg', width: 'half', loading: 'lazy', border: true },
  Icon: { size: 'lg', color: 'success', tile: true },
  Avatar: { size: 'lg', shape: 'square', tone: 'accent' },
  Badge: { tone: 'accent', size: 'lg', variant: 'solid', dot: true },
  CodeBlock: { wrap: true, size: 'lg', radius: 'sm' },
  Value: { size: 'lg', weight: 'normal', prefix: '$', tone: 'success', emphasis: true, align: 'center' },
  Progress: { size: 'lg', tone: 'success', showLabel: false },
  Table: { density: 'compact', striped: true, columnAligns: ['start', 'end', 'end'], emphasisColumn: 2, sortable: true, border: true, radius: 'md', verticalAlign: 'middle' },
  BarChart: { tone: 'warning', showGrid: false, orientation: 'horizontal' },
  LineChart: { tone: 'success', showGrid: false, showDots: false, strokeWidth: 3 },
  Button: { size: 'lg', variant: 'secondary', icon: 'check', fullWidth: true, tone: 'accent', radius: 'md' },
  Slider: { size: 'lg', tone: 'accent', step: 4, showBounds: false },
  Stepper: { size: 'lg', radius: 'lg' },
  Input: { size: 'lg', description: '也可以填写烘焙商标注的批次名。', inputMode: 'text', radius: 'lg' },
  Textarea: { size: 'lg', rows: 6, monospace: true, radius: 'lg' },
  Checkbox: { size: 'lg', strikeThrough: true },
  Switch: { size: 'lg', description: '可随时切换。' },
  Select: { size: 'lg', radius: 'lg' },
  RadioGroup: { size: 'lg', orientation: 'horizontal' },
  SegmentedControl: { size: 'lg', fullWidth: true },
  DatePicker: { size: 'lg', radius: 'lg' },
  CopyButton: { size: 'lg', variant: 'primary', icon: 'code', fullWidth: true, tone: 'accent' },
  Link: { size: 'lg', variant: 'outline' },
  Show: {},
  Carousel: { columns: 2, gap: 'lg' },
  Formula: { inline: true, size: 'lg', color: 'info' },
  DonutChart: { size: 'lg', showPercentage: false },
  Diagram: { tone: 'neutral', gap: 'lg', radius: 'sm', defaultOpen: true },
  GeoMap: { tone: 'neutral', showCoordinates: false },
  Stack: { direction: 'row', gap: 'lg', padding: 'md', align: 'center', justify: 'between', wrap: true, rowGap: 'xs' },
  Spacer: { size: 'lg', orientation: 'horizontal', grow: true },
  ScrollArea: { height: 'sm', radius: 'lg' },
  AspectRatio: { ratio: '1:1', radius: 'lg' },
  NumberInput: { size: 'lg', step: 0.5, radius: 'lg' },
  RangeSlider: { size: 'lg', tone: 'accent', step: 2, showBounds: false },
  Combobox: { size: 'lg', placeholder: '搜索产区，例如云南', radius: 'lg' },
  MultiSelect: { size: 'lg', placeholder: '选择杯测到的风味', radius: 'lg' },
  Tabs: { size: 'lg', variant: 'pill', fullWidth: true },
  Tooltip: { placement: 'bottom', radius: 'sm' },
  Popover: { title: '实验笔记', placement: 'right', radius: 'lg' },
  Dialog: { size: 'lg', description: '同一批次、同一研磨刻度，两位记录者独立杯测。', radius: 'xl' },
  Spinner: { size: 'lg', tone: 'accent' },
  Skeleton: { size: 'lg', lines: 4, animate: false, radius: 'none' },
  Alert: { title: '校准温度计', tone: 'warning', radius: 'lg' },
  AreaChart: { tone: 'neutral', showGrid: false, strokeWidth: 3 },
  ScatterChart: { tone: 'neutral', showGrid: false, pointSize: 6 },
} as const satisfies Record<UINode['type'], Record<string, unknown>>;

export function customPrimitive(type: UINode['type']) {
  if (type === 'Show') {
    return {
      ...primitives.Show,
      children: [{ ...readinessCard, props: { ...readinessCard.props, surface: 'success' } }],
    };
  }
  const tree = primitives[type];
  return { ...tree, props: { ...tree.props, ...customPrimitiveProps[type] } };
}
