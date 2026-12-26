# 基础组件参考

本页由 Shared 组件目录生成。修改元数据后，在项目根目录运行 `pnpm test fixtures/component-reference.test.ts -u` 更新。

“可绑定”表示允许把状态或计算结果用于这个属性。默认值只列协议补齐的行为值，省略的外观参数由客户端主题和组件处理。事件说明列出源文中的回调属性，编译后以事件标识传递。

[Box](#box) · [Text](#text) · [Markdown](#markdown) · [Slider](#slider) · [Button](#button) · [Row](#row) · [Grid](#grid) · [Heading](#heading) · [Divider](#divider) · [Progress](#progress) · [Input](#input) · [Checkbox](#checkbox) · [Select](#select) · [Value](#value) · [Card](#card) · [List](#list) · [Disclosure](#disclosure) · [Image](#image) · [Icon](#icon) · [Avatar](#avatar) · [Badge](#badge) · [CodeBlock](#codeblock) · [Table](#table) · [BarChart](#barchart) · [LineChart](#linechart) · [Switch](#switch) · [Textarea](#textarea) · [RadioGroup](#radiogroup) · [SegmentedControl](#segmentedcontrol) · [Stepper](#stepper)

## Box

容器。 纵向布局，默认透明、无边框。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `padding` | none / sm / md / lg | 否 | — | 是 | — |
| `gap` | none / sm / md / lg | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `radius` | none / sm / md / lg | 否 | — | 是 | — |
| `surface` | default / subtle | 否 | — | 是 | — |
| `border` | boolean | 否 | — | 是 | — |

## Text

叶节点。 短正文，默认常规字重、主色。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `weight` | normal / medium / semibold | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |
| `color` | primary / secondary | 否 | — | 是 | — |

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
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `step` | number | 否 | — | 否 | 正数，max 和 value 均须从 min 按整步到达 |

## Button

叶节点。 点击时更新状态。默认主按钮、按内容定宽。

点击事件为 `onClick`，无载荷。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onClick` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `variant` | primary / secondary / ghost | 否 | — | 是 | — |
| `icon` | calendar / clock / location / mountain / star / check / coffee / heart | 否 | — | 否 | — |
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

叶节点。 展示完成百分比，默认中性色。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `value` | number | 是 | — | 是 | 0–100 |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |

## Input

叶节点。 单行文本。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 否 | — |

## Checkbox

叶节点。 复选框，状态为布尔。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |

## Select

叶节点。 下拉单选。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | string[] | 是 | — | 否 | 非空且各项非空、不重复，须包含 value |

## Value

叶节点。 显示 value × scale + offset，要求有限结果。源文一律提供 value。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `value` | number | 否 | — | 是 | 与 source 二选一 |
| `source` | string | 否 | — | 否 | 静态树数字控件引用 |
| `scale` | number | 否 | `1` | 否 | — |
| `offset` | number | 否 | `0` | 否 | — |
| `precision` | number | 否 | `2` | 是 | 0–6，最大小数位 |
| `unit` | string | 否 | — | 是 | — |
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
| `surface` | default / subtle | 否 | — | 是 | — |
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
| `label` | string | 是 | — | 否 | — |
| `defaultOpen` | boolean | 否 | `false` | 否 | — |
| `variant` | plain / card | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## Image

叶节点。 显示本地配图，默认全宽，alt 描述图片。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `asset` | alpine / coast | 是 | — | 否 | — |
| `alt` | string | 是 | — | 否 | — |
| `aspectRatio` | 16:9 / 4:3 / 1:1 | 否 | `"16:9"` | 是 | — |
| `fit` | cover / contain | 否 | `"cover"` | 是 | — |
| `width` | full / half / third | 否 | — | 是 | — |
| `radius` | none / sm / md / lg | 否 | — | 是 | — |

## Icon

叶节点。 单色图标，label 提供可访问名称。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | calendar / clock / location / mountain / star / check / coffee / heart | 是 | — | 否 | — |
| `label` | string | 是 | — | 否 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `color` | primary / secondary | 否 | — | 是 | — |

## Avatar

叶节点。 姓名头像，默认圆形。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | string | 是 | — | 否 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `shape` | circle / square | 否 | — | 是 | — |

## Badge

叶节点。 状态徽标，默认浅底。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `content` | string | 是 | — | 是 | — |
| `tone` | neutral / success / warning | 否 | `"neutral"` | 是 | — |
| `variant` | soft / outline | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## CodeBlock

叶节点。 字面代码，默认长行横向滚动。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `code` | string | 是 | — | 否 | — |
| `language` | string | 否 | — | 否 | — |
| `wrap` | boolean | 否 | — | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |

## Table

叶节点。 精确数值或条目对照，默认无条纹、起始对齐。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `caption` | string | 是 | — | 否 | — |
| `columns` | string[] | 是 | — | 否 | 非空且每项非空 |
| `rows` | string[][] | 是 | — | 否 | 每行与 columns 等长 |
| `density` | compact / regular | 否 | — | 是 | — |
| `striped` | boolean | 否 | — | 是 | — |
| `align` | start / center / end | 否 | — | 是 | — |

## BarChart

叶节点。 比较单组分类数据，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `labels` | string[] | 是 | — | 否 | 非空且每项非空 |
| `values` | number[] | 是 | — | 否 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |

## LineChart

叶节点。 展示单组数据趋势，默认强调色、有网格。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `labels` | string[] | 是 | — | 否 | 非空且每项非空 |
| `values` | number[] | 是 | — | 否 | 与 labels 等长且均非负 |
| `unit` | string | 否 | — | 是 | — |
| `tone` | neutral / accent | 否 | — | 是 | — |
| `showGrid` | boolean | 否 | — | 是 | — |

## Switch

叶节点。 开关，状态为布尔。

受控属性为 `checked`，`onChange` 接收 `boolean`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `checked` | boolean | 是 | — | 是 | — |

## Textarea

叶节点。 多行文本，默认显示三行。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `placeholder` | string | 否 | — | 否 | — |
| `rows` | number | 否 | — | 是 | 2–12 |

## RadioGroup

叶节点。 平铺单选，默认纵排。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | string[] | 是 | — | 否 | 非空且各项非空、不重复，须包含 value |
| `orientation` | horizontal / vertical | 否 | — | 是 | — |

## SegmentedControl

叶节点。 切换少量并列选项，默认按内容定宽。

受控属性为 `value`，`onChange` 接收 `string`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | string | 是 | — | 是 | — |
| `options` | string[] | 是 | — | 否 | 非空且各项非空、不重复，须包含 value |
| `fullWidth` | boolean | 否 | — | 是 | — |

## Stepper

叶节点。 按 1 增减，min < max 且 value 在闭区间内。

受控属性为 `value`，`onChange` 接收 `number`。

| 属性 | 类型或取值 | 必填 | 默认值 | 可绑定 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `label` | string | 是 | — | 否 | — |
| `onChange` | string | 是 | — | 否 | — |
| `disabled` | boolean | 否 | `false` | 是 | — |
| `size` | sm / md / lg | 否 | — | 是 | — |
| `value` | number | 是 | — | 是 | — |
| `min` | number | 否 | `0` | 否 | — |
| `max` | number | 否 | `100` | 否 | — |
