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
      options: ['细研磨', '中研磨', '粗研磨'],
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
    props: {},
    children: [
      { id: 'card-title', type: 'Heading', props: { content: '海岸手冲' } },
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
    props: { name: 'flask', label: '实验烧瓶' },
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
    props: { label: '滤纸类型', options: ['漂白滤纸', '原色滤纸'], value: '漂白滤纸', onChange: 'event_filter_paper' },
  },
  SegmentedControl: {
    id: 'segmented-control',
    type: 'SegmentedControl',
    props: { label: '冲煮方式', options: ['热饮', '冰饮'], value: '热饮', onChange: 'event_brew_style' },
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
} satisfies Record<UINode['type'], unknown>;

export const customPrimitiveProps = {
  Box: { padding: 'lg', gap: 'lg', align: 'center', radius: 'lg', surface: 'warning', border: true },
  Row: { padding: 'lg', gap: 'lg', align: 'center', justify: 'center', wrap: true },
  Grid: { padding: 'lg', gap: 'lg', columns: 1 },
  Card: { padding: 'lg', gap: 'lg', align: 'center', radius: 'sm', surface: 'subtle', border: false },
  List: { density: 'compact', marker: 'none' },
  Disclosure: { variant: 'card', size: 'lg' },
  Divider: { variant: 'dashed', weight: 'thick' },
  Heading: { level: 1, align: 'center' },
  Text: { size: 'lg', weight: 'semibold', align: 'center', color: 'secondary' },
  Markdown: { density: 'compact' },
  Image: { radius: 'lg', width: 'half' },
  Icon: { size: 'lg', color: 'secondary', tile: true },
  Avatar: { size: 'lg', shape: 'square' },
  Badge: { tone: 'info', size: 'lg', variant: 'outline', dot: true },
  CodeBlock: { wrap: true, size: 'lg' },
  Value: { size: 'lg', weight: 'normal', prefix: '$', tone: 'success', emphasis: true },
  Progress: { size: 'lg', tone: 'success', showLabel: false },
  Table: { density: 'compact', striped: true, columnAligns: ['start', 'end', 'end'], emphasisColumn: 2 },
  BarChart: { tone: 'neutral', showGrid: false },
  LineChart: { tone: 'neutral', showGrid: false },
  Button: { size: 'lg', variant: 'secondary', icon: 'check', fullWidth: true },
  Slider: { size: 'lg', tone: 'accent', step: 4, showBounds: false },
  Stepper: { size: 'lg' },
  Input: { size: 'lg' },
  Textarea: { size: 'lg', rows: 6, monospace: true },
  Checkbox: { size: 'lg', strikeThrough: true },
  Switch: { size: 'lg' },
  Select: { size: 'lg' },
  RadioGroup: { size: 'lg', orientation: 'horizontal' },
  SegmentedControl: { size: 'lg', fullWidth: true },
  DatePicker: { size: 'lg' },
  CopyButton: { size: 'lg', variant: 'primary', icon: 'code' },
  Link: { size: 'lg', variant: 'outline' },
  Show: {},
  Carousel: { columns: 2, gap: 'lg' },
  Formula: { inline: true, size: 'lg' },
  DonutChart: { size: 'lg' },
  Diagram: { tone: 'neutral' },
  GeoMap: { tone: 'neutral' },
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
