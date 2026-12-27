# 基础组件参考

本页由 Shared 组件目录生成。修改元数据后，在项目根目录运行 `pnpm test fixtures/component-reference.test.ts -u` 更新。

“可绑定”表示允许把状态或计算结果用于这个属性。默认值只列协议补齐的行为值，省略的外观参数由客户端主题和组件处理。事件说明列出源文中的回调属性，编译后以事件标识传递。

[Box](#box) · [Text](#text) · [Markdown](#markdown) · [Slider](#slider) · [Button](#button) · [Row](#row) · [Grid](#grid) · [Heading](#heading) · [Divider](#divider) · [Progress](#progress) · [Input](#input) · [Checkbox](#checkbox) · [Select](#select) · [Value](#value) · [Card](#card) · [List](#list) · [Disclosure](#disclosure) · [Image](#image) · [Icon](#icon) · [Avatar](#avatar) · [Badge](#badge) · [CodeBlock](#codeblock) · [Table](#table) · [BarChart](#barchart) · [LineChart](#linechart) · [Switch](#switch) · [Textarea](#textarea) · [RadioGroup](#radiogroup) · [SegmentedControl](#segmentedcontrol) · [Stepper](#stepper) · [DatePicker](#datepicker) · [CopyButton](#copybutton) · [Link](#link) · [Show](#show) · [Carousel](#carousel) · [Formula](#formula) · [DonutChart](#donutchart) · [Diagram](#diagram) · [GeoMap](#geomap) · [Stack](#stack) · [Spacer](#spacer) · [ScrollArea](#scrollarea) · [AspectRatio](#aspectratio) · [NumberInput](#numberinput) · [RangeSlider](#rangeslider) · [Combobox](#combobox) · [MultiSelect](#multiselect) · [Tabs](#tabs) · [Tooltip](#tooltip) · [Popover](#popover) · [Dialog](#dialog) · [Spinner](#spinner) · [Skeleton](#skeleton) · [Alert](#alert) · [AreaChart](#areachart) · [ScatterChart](#scatterchart)

## Box

容器。 纵向布局，默认透明、无边框。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `radius` | none / sm / md / lg | 否 | — | 是 | — |
| `surface` | default / subtle / success / warning | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |

## Text

叶节点。 短正文，默认常规字重、主色。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `weight` | normal / medium / semibold | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning | 否 | — | 是 | — |

## Markdown

叶节点。 容器中的 Markdown 段落、列表或字面代码，换行写成 JSON 转义。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `density` | compact / regular | 否 | — | 是 | — |

## Slider

叶节点。 调节数值，min < max 且 value 在闭区间内。min、max、value 均为整数时缺省步长为 1，否则任意步长。默认中性色。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `step` | number | 否 | — | 否 | 正数，max 和 value 均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |
| `showBounds` | boolean | 否 | — | 是 | — |

## Button

叶节点。 点击时更新状态。默认主按钮、按内容定宽。

点击事件为 `onClick`，无载荷。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onClick` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | primary / secondary / ghost | 否 | — | 是 | — |
| `icon` | calendar / clock / location / mountain / star / check / coffee / heart / flask / target / wallet / settings / info / chart / shield / copy / reset / play / code / external / plus / minus / search / filter / download / upload / trash / edit / send / user / users / mail / bell / globe / bookmark / lock / eye / arrow-right / arrow-left / chevron-down / check-circle / alert-circle / bar-chart / trending-up / sun / moon / zap / book / home / tag | 否 | — | 是 | — |
| `fullWidth` | boolean | 否 | — | 是 | — |

## Row

容器。 横向布局，默认基线对齐、两端分布、不换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `justify` | start / center / end / between | 否 | — | 是 | — |
| `wrap` | boolean | 否 | — | 是 | — |

## Grid

容器。 响应式多列布局，默认最多两列，空间不足会换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `columns` | 1 / 2 / 3 / 4 | 否 | — | 是 | — |

## Heading

叶节点。 结构标题，默认二级。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `level` | 1 / 2 / 3 | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |

## Divider

叶节点。 分隔线，默认细实线。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `variant` | solid / dashed | 否 | — | 是 | — |
| `weight` | thin / thick | 否 | — | 是 | — |

## Progress

叶节点。 展示完成百分比，默认中性色。showLabel 为 false 时隐藏可见标签和读数，保留可访问名称。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `value` | number | 是 | — | 是 | 0–100 |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / violet | 否 | — | 是 | — |
| `showLabel` | boolean | 否 | — | 是 | — |

## Input

叶节点。 单行文本。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 是 | — |

## Checkbox

叶节点。 复选框，状态为布尔。可在勾选后划去任务文字。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `strikeThrough` | boolean | 否 | — | 是 | — |

## Select

叶节点。 下拉单选。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一，须包含 value |

## Value

叶节点。 显示 value × scale + offset，要求有限结果。源文一律提供 value。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `value` | number | 否 | — | 是 | 与 source 二选一 |
| `source` | string | 否 | — | 否 | 静态树数字控件引用 |
| `scale` | number | 否 | `1` | 否 | — |
| `offset` | number | 否 | `0` | 否 | — |
| `precision` | number | 否 | — | 是 | 0–6，固定小数位数，整数也补零。省略时整数不补零，非整数默认 2 位 |
| `unit` | string | 否 | — | 是 | — |
| `prefix` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning | 否 | — | 是 | — |
| `emphasis` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `weight` | normal / medium / semibold | 否 | — | 是 | — |

## Card

容器。 突出一组相关内容，默认有主题表面、边框和圆角。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `radius` | none / sm / md / lg | 否 | — | 是 | — |
| `surface` | default / subtle / success / warning | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |

## List

容器。 列表，默认项目符号，ordered 为 true 时编号。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ordered` | boolean | 否 | `false` | 是 | — |
| `marker` | default / none | 否 | — | 是 | — |
| `density` | compact / regular | 否 | — | 是 | — |

## Disclosure

容器。 展示可展开的补充说明，默认普通折叠样式。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `defaultOpen` | boolean | 否 | `false` | 否 | — |
| `variant` | plain / card | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## Image

叶节点。 显示本地配图，默认全宽，alt 描述图片。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `asset` | alpine / coast | 是 | — | 否 | — |
| `alt` | string | 是 | — | 是 | — |
| `aspectRatio` | 16:9 / 4:3 / 1:1 | 否 | `"16:9"` | 是 | — |
| `fit` | cover / contain | 否 | `"cover"` | 是 | — |
| `width` | full / half / third | 否 | — | 是 | — |
| `radius` | none / sm / md / lg | 否 | — | 是 | — |
| `loading` | eager / lazy | 否 | — | 是 | — |

## Icon

叶节点。 单色图标，label 提供可访问名称。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | calendar / clock / location / mountain / star / check / coffee / heart / flask / target / wallet / settings / info / chart / shield / copy / reset / play / code / external / plus / minus / search / filter / download / upload / trash / edit / send / user / users / mail / bell / globe / bookmark / lock / eye / arrow-right / arrow-left / chevron-down / check-circle / alert-circle / bar-chart / trending-up / sun / moon / zap / book / home / tag | 是 | — | 是 | — |
| `label` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning | 否 | — | 是 | — |
| `tile` | boolean | 否 | — | 是 | — |

## Avatar

叶节点。 姓名头像，默认圆形。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `shape` | circle / square | 否 | — | 是 | — |

## Badge

叶节点。 状态徽标，默认浅底。可加状态点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `tone` | neutral / success / warning / info | 否 | `"neutral"` | 是 | — |
| `variant` | soft / outline | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `dot` | boolean | 否 | — | 是 | — |

## CodeBlock

叶节点。 字面代码，默认长行横向滚动。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `code` | string | 是 | — | 否 | — |
| `language` | string | 否 | — | 否 | — |
| `wrap` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## Table

叶节点。 精确数值或条目对照，默认无条纹、起始对齐。sortable 开启时可按列排序。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `caption` | string | 是 | — | 是 | — |
| `columns` | string[] | 是 | — | 是 | 非空且每项非空 |
| `rows` | string[][] | 是 | — | 是 | 每行与 columns 等长 |
| `density` | compact / regular | 否 | — | 是 | — |
| `striped` | boolean | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `sortable` | boolean | 否 | — | 是 | — |
| `columnAligns` | string[] | 否 | — | 是 | 与 columns 等长，每项为 start、center 或 end |
| `emphasisColumn` | number | 否 | — | 是 | 从 0 起算，须为现有列索引 |

## BarChart

叶节点。 比较单组分类数据，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |

## LineChart

叶节点。 展示一组或两组数据趋势，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
| `seriesName` | string | 否 | — | 是 | — |
| `compareName` | string | 否 | — | 是 | 与 compareValues 同时提供 |
| `compareValues` | number[] | 否 | — | 是 | 与 compareName 同时提供，与 labels 等长且均非负 |

## Switch

叶节点。 开关，状态为布尔。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |

## Textarea

叶节点。 多行文本，默认显示三行。可用等宽字体编辑代码。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 是 | — |
| `rows` | number | 否 | — | 是 | 2–12 |
| `monospace` | boolean | 否 | — | 是 | — |

## RadioGroup

叶节点。 平铺单选，默认纵排。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一，须包含 value |
| `orientation` | horizontal / vertical | 否 | — | 是 | — |

## SegmentedControl

叶节点。 切换少量并列选项，默认按内容定宽。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一，须包含 value |
| `fullWidth` | boolean | 否 | — | 是 | — |

## Stepper

叶节点。 按 1 增减，min < max 且 value 在闭区间内。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |

## DatePicker

叶节点。 选择单个日历日并发出字符串 input 事件。value 必须在提供的 min 和 max 范围内，包含端点。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |
| `min` | string | 否 | — | 否 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |
| `max` | string | 否 | — | 否 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |

## CopyButton

叶节点。 用户主动点击时复制 text，默认标签为“复制”，默认图标为 copy。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `text` | string | 是 | — | 是 | — |
| `label` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | primary / secondary / ghost | 否 | — | 是 | — |
| `icon` | calendar / clock / location / mountain / star / check / coffee / heart / flask / target / wallet / settings / info / chart / shield / copy / reset / play / code / external / plus / minus / search / filter / download / upload / trash / edit / send / user / users / mail / bell / globe / bookmark / lock / eye / arrow-right / arrow-left / chevron-down / check-circle / alert-circle / bar-chart / trending-up / sun / moon / zap / book / home / tag | 否 | — | 是 | — |
| `disabled` | boolean | 否 | — | 是 | — |

## Link

叶节点。 显示目标主机名，用户主动点击时在隔离窗口打开。默认普通链接。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `href` | string | 是 | — | 否 | 显式 HTTPS、有主机名且无凭据、空白或反斜杠 |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | plain / outline | 否 | — | 是 | — |

## Show

容器。 当 when 为 true 时显示子节点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `when` | boolean | 是 | — | 是 | — |

## Carousel

容器。 横向浏览子节点，默认显示最多三列。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `columns` | 1 / 2 / 3 / 4 | 否 | `3` | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |

## Formula

叶节点。 排版数学表达式，默认独立显示。无效表达式回退为字面文本。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `expression` | string | 是 | — | 是 | — |
| `inline` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## DonutChart

叶节点。 显示分类占比和合计，允许所有值为零。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## Diagram

叶节点。 显示分层节点和向下的连线。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `levels` | string[][] | 是 | — | 是 | 非空且各层非空，节点名均非空且全局唯一 |
| `edges` | string[][] | 是 | — | 是 | 每项为 [来源名, 目标名]，只可连向更靠下的层 |
| `tone` | neutral / accent | 否 | — | 是 | — |

## GeoMap

叶节点。 在离线示意地图上标注地点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `latitudes` | number[] | 是 | — | 是 | 与 labels 等长，纬度范围为 −90 到 90 |
| `longitudes` | number[] | 是 | — | 是 | 与 labels 等长，经度范围为 −180 到 180 |
| `tone` | neutral / accent | 否 | — | 是 | — |

## Stack

容器。 沿行或列排列子节点，默认纵向且不换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `direction` | row / column | 否 | `"column"` | 是 | — |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `justify` | start / center / end / between | 否 | — | 是 | — |
| `wrap` | boolean | 否 | `false` | 是 | — |

## Spacer

叶节点。 保留固定间距，grow 启用时占据剩余空间。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `orientation` | horizontal / vertical | 否 | `"vertical"` | 是 | — |
| `grow` | boolean | 否 | `false` | 是 | — |

## ScrollArea

容器。 固定令牌高度的滚动容器。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `height` | sm / md / lg | 否 | `"md"` | 是 | — |

## AspectRatio

容器。 以固定比例展示子节点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ratio` | 16:9 / 4:3 / 1:1 | 否 | `"16:9"` | 是 | — |

## NumberInput

叶节点。 输入有限数并支持微调。min < max，value 在闭区间内。显式指定 step 时，max 和 value 须从 min 按整步到达。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `step` | number | 否 | — | 否 | 正数，max 和 value 均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |

## RangeSlider

叶节点。 调节区间的两个端点。min < max。min、max、两个端点均为整数时缺省步长为 1，否则任意步长。

受控属性为 `value`，`onChange` 接收 `number[]`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number[] | 是 | — | 是 | 两个有序有限数，均在 min 到 max 的闭区间内 |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `step` | number | 否 | — | 否 | 正数，max 和两个端点均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showBounds` | boolean | 否 | — | 是 | — |

## Combobox

叶节点。 筛选并选择一个选项，提交字符串值。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一，须包含 value |
| `placeholder` | string | 否 | — | 是 | — |

## MultiSelect

叶节点。 选择零个或多个选项，提交字符串数组。

受控属性为 `value`，`onChange` 接收 `string[]`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string[] | 是 | — | 是 | 可以为空，不重复且每项都是当前选项的值 |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一 |
| `placeholder` | string | 否 | — | 是 | — |

## Tabs

容器。 由 value 和 onChange 控制选中的标签页。options 与直接子节点按顺序一一对应，动态列表放在面板内。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空同质数组。每项为非空字符串，或有非空 label 和 value 的记录。值唯一，须包含 value |
| `variant` | line / pill | 否 | `"line"` | 是 | — |

## Tooltip

叶节点。 悬停或聚焦时展示简短说明。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `content` | string | 是 | — | 是 | — |
| `placement` | top / bottom / left / right | 否 | `"top"` | 是 | — |

## Popover

容器。 点击后在触发点旁展开子节点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `title` | string | 否 | — | 是 | — |
| `placement` | top / bottom / left / right | 否 | `"bottom"` | 是 | — |

## Dialog

容器。 点击后打开模态对话框。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `title` | string | 是 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |

## Spinner

叶节点。 以可访问标签说明等待状态。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `tone` | neutral / accent | 否 | `"neutral"` | 是 | — |

## Skeleton

叶节点。 显示加载占位，默认三行并启用动画。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `lines` | 1 / 2 / 3 / 4 / 5 / 6 | 否 | `3` | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `animate` | boolean | 否 | `true` | 是 | — |

## Alert

叶节点。 展示状态、提醒或错误反馈。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `title` | string | 否 | — | 是 | — |
| `tone` | neutral / info / success / warning / danger | 否 | `"neutral"` | 是 | — |

## AreaChart

叶节点。 用面积展示一组数值趋势，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |

## ScatterChart

叶节点。 展示成对的数值点位，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `xValues` | number[] | 是 | — | 是 | 与 labels 等长，允许负数 |
| `yValues` | number[] | 是 | — | 是 | 与 labels 等长，允许负数 |
| `xLabel` | string | 否 | — | 是 | — |
| `yLabel` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
