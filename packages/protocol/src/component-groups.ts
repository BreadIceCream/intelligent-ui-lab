import type { UINode } from './types';

type Component = UINode['type'];

// 每项只登记一次。外层分组及键的顺序沿用组件页面，任务主题用于生成时按需查阅。
const directory: Record<string, Partial<Record<Component, string>>> = {
  布局与容器: {
    Box: '布局排列', Row: '布局排列', Grid: '布局排列', Stack: '布局排列', Spacer: '布局排列',
    ScrollArea: '容器与列表', AspectRatio: '容器与列表', Card: '容器与列表', List: '容器与列表',
    Disclosure: '分组与切换', Tabs: '分组与切换', Show: '分组与切换', Carousel: '分组与切换', Divider: '布局排列',
  },
  内容与媒体: {
    Heading: '文字与排版', Text: '文字与排版', Markdown: '文字与排版',
    Image: '图像与标识', Icon: '图像与标识', Avatar: '图像与标识', Badge: '图像与标识',
    CodeBlock: '文字与排版', Formula: '文字与排版',
  },
  数据展示: {
    Value: '读数与表格', Progress: '读数与表格', Table: '读数与表格',
    BarChart: '统计图表', LineChart: '统计图表', AreaChart: '统计图表', ScatterChart: '统计图表', DonutChart: '统计图表',
    Diagram: '关系与地图', GeoMap: '关系与地图',
  },
  输入与操作: {
    Button: '操作与链接', Slider: '数值输入', RangeSlider: '数值输入', Stepper: '数值输入', NumberInput: '数值输入',
    Input: '文本与日期', Textarea: '文本与日期', Checkbox: '选项与开关', Switch: '选项与开关', Select: '选项与开关',
    Combobox: '选项与开关', MultiSelect: '选项与开关', RadioGroup: '选项与开关', SegmentedControl: '选项与开关',
    DatePicker: '文本与日期', CopyButton: '操作与链接', Link: '操作与链接',
  },
  反馈与浮层: {
    Tooltip: '提示与浮层', Popover: '提示与浮层', Dialog: '提示与浮层',
    Spinner: '加载与反馈', Skeleton: '加载与反馈', Alert: '加载与反馈',
  },
};

const groups = new Map<string, Component[]>();
const topics = new Map<string, Component[]>();
for (const [group, members] of Object.entries(directory)) {
  const components: Component[] = [];
  groups.set(group, components);
  for (const [component, topic] of Object.entries(members) as [Component, string][]) {
    components.push(component);
    const collection = topics.get(topic);
    if (collection) collection.push(component);
    else topics.set(topic, [component]);
  }
}

export const componentGroups: Record<string, readonly Component[]> = Object.freeze(Object.fromEntries(groups));
export const componentTopics: Record<string, readonly Component[]> = Object.freeze(Object.fromEntries(topics));
