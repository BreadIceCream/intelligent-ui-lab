# 基础组件参考

本页由 Shared 组件目录生成。修改元数据后，在项目根目录运行 `pnpm test fixtures/component-reference.test.ts -u` 更新。

各组件的属性表按模型可用的 JSX 列出。静态组件树有差异时另列说明。“可绑定”表示允许把状态或计算结果用于这个属性。默认值只列协议补齐的行为值，省略的外观参数由客户端主题和组件处理。事件说明列出源文中的回调属性，编译后以事件标识传递。

[Box](#box) · [Text](#text) · [Markdown](#markdown) · [Slider](#slider) · [Button](#button) · [Row](#row) · [Grid](#grid) · [Heading](#heading) · [Divider](#divider) · [Progress](#progress) · [Input](#input) · [Checkbox](#checkbox) · [Select](#select) · [Value](#value) · [Card](#card) · [List](#list) · [Disclosure](#disclosure) · [Image](#image) · [Icon](#icon) · [Avatar](#avatar) · [Badge](#badge) · [CodeBlock](#codeblock) · [Table](#table) · [BarChart](#barchart) · [LineChart](#linechart) · [Switch](#switch) · [Textarea](#textarea) · [RadioGroup](#radiogroup) · [SegmentedControl](#segmentedcontrol) · [Stepper](#stepper) · [DatePicker](#datepicker) · [CopyButton](#copybutton) · [Link](#link) · [Show](#show) · [Carousel](#carousel) · [Formula](#formula) · [DonutChart](#donutchart) · [Diagram](#diagram) · [GeoMap](#geomap) · [Stack](#stack) · [Spacer](#spacer) · [ScrollArea](#scrollarea) · [AspectRatio](#aspectratio) · [NumberInput](#numberinput) · [RangeSlider](#rangeslider) · [Combobox](#combobox) · [MultiSelect](#multiselect) · [Tabs](#tabs) · [Tooltip](#tooltip) · [Popover](#popover) · [Dialog](#dialog) · [Spinner](#spinner) · [Skeleton](#skeleton) · [Alert](#alert) · [AreaChart](#areachart) · [ScatterChart](#scatterchart)

## Box

容器。 纵向，默认透明无边框。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingX` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingY` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `grow` | boolean | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `surface` | default / subtle / success / warning / accent / info / danger | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |

## Text

叶节点。 短正文，默认常规字重、主色。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `weight` | normal / medium / semibold / bold | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning / info / danger | 否 | — | 是 | — |
| `italic` | boolean | 否 | — | 是 | — |
| `decoration` | none / underline / line-through | 否 | — | 是 | — |

## Markdown

叶节点。 Markdown 段落、列表、代码示例，换行用 JSON 转义。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `density` | compact / regular | 否 | — | 是 | — |

## Slider

叶节点。 滑块。min < max，value 在闭区间内。三者全为整数时默认步长 1，否则不限。默认中性色。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `step` | number | 否 | — | 否 | 正数，max 和 value 均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |
| `showBounds` | boolean | 否 | — | 是 | — |

## Button

叶节点。 点击更新状态，默认主按钮、按内容定宽。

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
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Row

容器。 横向，默认基线对齐、两端分布、不换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingX` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingY` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `grow` | boolean | 否 | — | 是 | — |
| `rowGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `columnGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `align` | start / center / end / stretch / baseline | 否 | — | 是 | — |
| `justify` | start / center / end / between / around / evenly | 否 | — | 是 | — |
| `wrap` | boolean | 否 | — | 是 | — |

## Grid

容器。 网格，默认最多两列，窄处换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingX` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingY` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `grow` | boolean | 否 | — | 是 | — |
| `rowGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `columnGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `columns` | 1 / 2 / 3 / 4 | 否 | — | 是 | — |

## Heading

叶节点。 标题，默认二级。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `level` | 1 / 2 / 3 | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning / info / danger | 否 | — | 是 | — |
| `weight` | normal / medium / semibold / bold | 否 | — | 是 | — |

## Divider

叶节点。 分隔线，默认细实线。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `variant` | solid / dashed | 否 | — | 是 | — |
| `weight` | thin / thick | 否 | — | 是 | — |
| `orientation` | horizontal / vertical | 否 | — | 是 | — |

## Progress

叶节点。 百分比，默认中性色。showLabel={false} 隐藏标签与读数，保留可访问名称。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `value` | number | 是 | — | 是 | 0–100 |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger / violet | 否 | — | 是 | — |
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
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 是 | — |
| `inputMode` | text / numeric / decimal / email / tel / url / search | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Checkbox

叶节点。 布尔勾选，可划去已完成项。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |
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
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一，须包含 value |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Value

叶节点。 必须传 value。显示 value × scale + offset，结果须有限。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `value` | number | 是 | — | 是 | — |
| `scale` | number | 否 | `1` | 否 | — |
| `offset` | number | 否 | `0` | 否 | — |
| `precision` | number | 否 | — | 是 | 0–6，固定小数位数，整数也补零。省略时整数不补零，非整数默认 2 位 |
| `unit` | string | 否 | — | 是 | — |
| `prefix` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `emphasis` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `weight` | normal / medium / semibold / bold | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |

**静态组件树的差异**

静态树使用下表中的要求替代上表的同名字段。仅在下表出现的属性不能用于 JSX。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `value` | number | 否 | — | 是 | 与 source 二选一 |
| `source` | string | 否 | — | 否 | 静态树数字控件引用 |

## Card

容器。 分组卡片，默认主题底色、边框、圆角。title 显示在内容前。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingX` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingY` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `grow` | boolean | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `surface` | default / subtle / success / warning / accent / info / danger | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |
| `title` | string | 否 | — | 是 | — |

## List

容器。 默认项目符号，ordered={true} 编号。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ordered` | boolean | 否 | `false` | 是 | — |
| `marker` | default / none | 否 | — | 是 | — |
| `density` | compact / regular | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |

## Disclosure

容器。 可展开的补充内容，默认普通折叠。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `defaultOpen` | boolean | 否 | `false` | 否 | — |
| `variant` | plain / card | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Image

叶节点。 本地图片，默认全宽，alt 写图片说明。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `asset` | alpine / coast | 是 | — | 否 | — |
| `alt` | string | 是 | — | 是 | — |
| `aspectRatio` | 16:9 / 4:3 / 1:1 / 3:2 / 2:3 / 3:4 / 9:16 | 否 | `"16:9"` | 是 | — |
| `fit` | cover / contain | 否 | `"cover"` | 是 | — |
| `width` | full / half / third | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |
| `loading` | eager / lazy | 否 | — | 是 | — |

## Icon

叶节点。 单色图标，label 为可访问名称。name 与 d 二选一。自绘只写路径，不写 SVG 标签。tile 省略 color 时随主题，浅色下蓝底白图。指定 color 则前景着色、底色变淡，primary 为正文色。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | calendar / clock / location / mountain / star / check / coffee / heart / flask / target / wallet / settings / info / chart / shield / copy / reset / play / code / external / plus / minus / search / filter / download / upload / trash / edit / send / user / users / mail / bell / globe / bookmark / lock / eye / arrow-right / arrow-left / chevron-down / check-circle / alert-circle / bar-chart / trending-up / sun / moon / zap / book / home / tag | 否 | — | 是 | — |
| `label` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning / info / danger | 否 | — | 是 | — |
| `tile` | boolean | 否 | — | 是 | — |
| `d` | string | 否 | — | 否 | 标准 SVG 路径，最多 4096 字符、256 条命令，坐标绝对值不超过 8192 |
| `viewBox` | string | 否 | — | 否 | 仅 d，默认 0 0 24 24，宽高 1–8192 |
| `fill` | none / currentColor | 否 | — | 是 | 仅 d，默认 none |
| `strokeWidth` | 1 / 1.25 / 1.5 / 1.75 / 2 / 2.5 / 3 / 4 | 否 | — | 是 | — |

## Avatar

叶节点。 姓名头像，默认圆形。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `shape` | circle / square | 否 | — | 是 | — |

## Badge

叶节点。 浅底状态徽标，可加圆点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `tone` | neutral / success / warning / info / danger / accent | 否 | `"neutral"` | 是 | — |
| `variant` | soft / outline / solid | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `dot` | boolean | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## CodeBlock

叶节点。 字面代码，长行默认横滚。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `code` | string | 是 | — | 否 | — |
| `language` | string | 否 | — | 否 | — |
| `wrap` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Table

叶节点。 表格，默认无条纹、起始对齐。sortable 启用列排序。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `caption` | string | 是 | — | 是 | — |
| `columns` | string[] | 是 | — | 是 | 非空且每项非空 |
| `rows` | string[][] | 是 | — | 是 | 每行与 columns 等长 |
| `density` | compact / regular | 否 | — | 是 | — |
| `striped` | boolean | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `sortable` | boolean | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `verticalAlign` | top / middle / bottom | 否 | — | 是 | — |
| `columnAligns` | string[] | 否 | — | 是 | 与 columns 等长，每项为 start、center 或 end |
| `emphasisColumn` | number | 否 | — | 是 | 从 0 起算，须为现有列索引 |

## BarChart

叶节点。 分类比较，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
| `defaultOpen` | boolean | 否 | — | 否 | — |
| `orientation` | horizontal / vertical | 否 | — | 是 | — |

## LineChart

叶节点。 一或两组趋势，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
| `defaultOpen` | boolean | 否 | — | 否 | — |
| `showDots` | boolean | 否 | — | 是 | — |
| `strokeWidth` | 1 / 1.25 / 1.5 / 1.75 / 2 / 2.5 / 3 / 4 | 否 | — | 是 | — |
| `seriesName` | string | 否 | — | 是 | — |
| `compareName` | string | 否 | — | 是 | 与 compareValues 同时提供 |
| `compareValues` | number[] | 否 | — | 是 | 与 compareName 同时提供，与 labels 等长且均非负 |

## Switch

叶节点。 布尔开关。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |

## Textarea

叶节点。 多行文本，默认三行，支持等宽字体。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 是 | — |
| `inputMode` | text / numeric / decimal / email / tel / url / search | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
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
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一，须包含 value |
| `orientation` | horizontal / vertical | 否 | — | 是 | — |

## SegmentedControl

叶节点。 分段单选，默认按内容定宽。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一，须包含 value |
| `fullWidth` | boolean | 否 | — | 是 | — |

## Stepper

叶节点。 按 1 增减，min < max，value 在闭区间内。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## DatePicker

叶节点。 选择日期，input 返回字符串。value 须在所给上下界内，含端点。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |
| `min` | string | 否 | — | 否 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |
| `max` | string | 否 | — | 否 | 0001–9999 年的有效公历日期，格式为 YYYY-MM-DD |

## CopyButton

叶节点。 点击复制 text，默认标签“复制”、图标 copy。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `text` | string | 是 | — | 是 | — |
| `label` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | primary / secondary / ghost | 否 | — | 是 | — |
| `icon` | calendar / clock / location / mountain / star / check / coffee / heart / flask / target / wallet / settings / info / chart / shield / copy / reset / play / code / external / plus / minus / search / filter / download / upload / trash / edit / send / user / users / mail / bell / globe / bookmark / lock / eye / arrow-right / arrow-left / chevron-down / check-circle / alert-circle / bar-chart / trending-up / sun / moon / zap / book / home / tag | 否 | — | 是 | — |
| `fullWidth` | boolean | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `disabled` | boolean | 否 | — | 是 | — |

## Link

叶节点。 显示主机名，点击在隔离窗口打开。默认普通链接。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `href` | string | 是 | — | 否 | 显式 HTTPS、有主机名且无凭据、空白或反斜杠 |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | plain / outline | 否 | — | 是 | — |

## Show

容器。 when={true} 时显示子节点。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `when` | boolean | 是 | — | 是 | — |

## Carousel

容器。 横向浏览，默认最多三列。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `columns` | 1 / 2 / 3 / 4 | 否 | `3` | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |

## Formula

叶节点。 数学排版，默认独立显示。无效时显示原文。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `expression` | string | 是 | — | 是 | — |
| `inline` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `color` | primary / secondary / accent / success / warning / info / danger | 否 | — | 是 | — |

## DonutChart

叶节点。 占比与合计，允许全零。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `showTotal` | boolean | 否 | — | 是 | — |
| `showPercentage` | boolean | 否 | — | 是 | — |

## Diagram

叶节点。 分层节点和向下的连线。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `levels` | string[][] | 是 | — | 是 | 非空且各层非空，节点名均非空且全局唯一 |
| `edges` | string[][] | 是 | — | 是 | 每项为 [来源名, 目标名]，只可连向更靠下的层 |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `defaultOpen` | boolean | 否 | — | 否 | — |

## GeoMap

叶节点。 离线地图标记。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `latitudes` | number[] | 是 | — | 是 | 与 labels 等长，纬度范围为 −90 到 90 |
| `longitudes` | number[] | 是 | — | 是 | 与 labels 等长，经度范围为 −180 到 180 |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showCoordinates` | boolean | 否 | — | 是 | — |

## Stack

容器。 按行或列排列，默认纵向不换行。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `direction` | row / column | 否 | `"column"` | 是 | — |
| `padding` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingX` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `paddingY` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `gap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `grow` | boolean | 否 | — | 是 | — |
| `rowGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `columnGap` | none / xs / sm / md / lg / xl | 否 | — | 是 | — |
| `align` | start / center / end / stretch / baseline | 否 | — | 是 | — |
| `justify` | start / center / end / between / around / evenly | 否 | — | 是 | — |
| `wrap` | boolean | 否 | `false` | 是 | — |

## Spacer

叶节点。 留空，grow 填满剩余空间。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `orientation` | horizontal / vertical | 否 | `"vertical"` | 是 | — |
| `grow` | boolean | 否 | `false` | 是 | — |

## ScrollArea

容器。 固定高度的滚动区域。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `height` | sm / md / lg | 否 | `"md"` | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## AspectRatio

容器。 固定宽高比。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ratio` | 16:9 / 4:3 / 1:1 / 3:2 / 2:3 / 3:4 / 9:16 | 否 | `"16:9"` | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## NumberInput

叶节点。 输入和微调数值。min < max，value 在闭区间内。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `step` | number | 否 | — | 否 | 正数，max 和 value 均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## RangeSlider

叶节点。 双滑块。min < max，边界与端点全为整数时默认步长 1，否则不限。

受控属性为 `value`，`onChange` 接收 `number[]`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | number[] | 是 | — | 是 | 两个有序有限数，均在 min 到 max 的闭区间内 |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `step` | number | 否 | — | 否 | 正数，max 和两个端点均须从 min 按整步到达 |
| `prefix` | string | 否 | — | 是 | — |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showBounds` | boolean | 否 | — | 是 | — |

## Combobox

叶节点。 可搜索单选，返回字符串。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一，须包含 value |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `placeholder` | string | 否 | — | 是 | — |

## MultiSelect

叶节点。 多选或清空，返回字符串数组。

受控属性为 `value`，`onChange` 接收 `string[]`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `value` | string[] | 是 | — | 是 | 可以为空，不重复且每项都是当前选项的值 |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一 |
| `placeholder` | string | 否 | — | 是 | — |

## Tabs

容器。 受控页签。每个选项按序对应一个直接子节点。动态列表放在面板内。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | option[] | 是 | — | 是 | 非空。全部为非空字符串，或全部为含非空字符串 label 和 value 的记录。值唯一，须包含 value |
| `fullWidth` | boolean | 否 | — | 是 | — |
| `variant` | line / pill | 否 | `"line"` | 是 | — |

## Tooltip

叶节点。 悬停或聚焦时显示提示。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `content` | string | 是 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `placement` | top / bottom / left / right | 否 | `"top"` | 是 | — |

## Popover

容器。 点击在触发点旁展开。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `title` | string | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `placement` | top / bottom / left / right | 否 | `"bottom"` | 是 | — |

## Dialog

容器。 点击打开模态对话框。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `title` | string | 是 | — | 是 | — |
| `description` | string | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |

## Spinner

叶节点。 带可访问名称的等待提示。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | `"neutral"` | 是 | — |

## Skeleton

叶节点。 加载占位，默认三行动画。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `lines` | 1 / 2 / 3 / 4 / 5 / 6 | 否 | `3` | 是 | — |
| `size` | sm / md / lg | 否 | `"md"` | 是 | — |
| `animate` | boolean | 否 | `true` | 是 | — |

## Alert

叶节点。 状态、提醒或错误信息。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `title` | string | 否 | — | 是 | — |
| `radius` | none / sm / md / lg / xl | 否 | — | 是 | — |
| `tone` | neutral / success / warning / info / danger / accent | 否 | `"neutral"` | 是 | — |

## AreaChart

叶节点。 面积趋势，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `values` | number[] | 是 | — | 是 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
| `defaultOpen` | boolean | 否 | — | 否 | — |
| `showDots` | boolean | 否 | — | 是 | — |
| `strokeWidth` | 1 / 1.25 / 1.5 / 1.75 / 2 / 2.5 / 3 / 4 | 否 | — | 是 | — |

## ScatterChart

叶节点。 散点，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 是 | — |
| `labels` | string[] | 是 | — | 是 | 非空且每项非空 |
| `xValues` | number[] | 是 | — | 是 | 与 labels 等长，允许负数 |
| `yValues` | number[] | 是 | — | 是 | 与 labels 等长，允许负数 |
| `xLabel` | string | 否 | — | 是 | — |
| `yLabel` | string | 否 | — | 是 | — |
| `tone` | neutral / accent / success / warning / info / danger | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |
| `pointSize` | 3 / 4 / 5 / 6 / 7 / 8 | 否 | — | 是 | — |
| `defaultOpen` | boolean | 否 | — | 否 | — |
