# Intelligent UI 基础组件选型

## 公开资料能确认什么

[OpenAI 工程原文](https://openai.com/index/how-we-built-intelligent-ui/)以 `box` 和 `text` 说明低层组件的粒度，并展示了配方换算、勾选清单、图片和数据可视化等场景。文章没有给出完整的内部注册表或每个组件的字段。下表是本项目的设计清单，数量不能用来推断 ChatGPT 内部组件总数。

| 参考 | 对项目的影响 | 适用边界 |
| --- | --- | --- |
| [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 公开组件目录](https://github.com/openai/apps-sdk-ui/blob/main/AGENTS.md) | 采用统一的组件默认值，为选择、表单、图片、徽标和代码展示提供独立入口 | 这是面向 ChatGPT 应用开发者的设计资源。组件同名也不保证契约与内部实现相同 |
| [Disdjj 对 Intelligent UI 的分析](https://github.com/Disdjj/intelligent-ui-demo/blob/main/ANALYSIS.md) | 区分可复用的布局、内容、数据节点与依赖宿主服务的业务组件 | 社区观察受样本与客户端版本限制。本文不把其推测的数量或实现协议当作官方规范 |
| [Thesys 的 Open Intelligent UI](https://github.com/thesysdev/open-intelligent-ui) | 借鉴其按布局、输入、媒体和数据组织能力的思路。把表格与图表用于不同问题，让组合样本共享基础组件 | 这是独立的开源实现。项目沿用自己的 UI 树与校验流程 |

## 本地目录

每一种类型均有[两种独立预设](../fixtures/primitives.ts)。默认版省略根节点的样式覆盖，自定义版在相同内容上合并[语义属性](../fixtures/README.md#自定义属性)。控件需要在两种预设下验证交互、载荷与禁用行为。布局、内容和数据类组件要能通过编辑输入观察结果，并保留正确的文档语义。

| 类别 | 类型 | 适用任务 |
| --- | --- | --- |
| 布局与结构 | `Box`、`Row`、`Grid`、`Card`、`List`、`Disclosure`、`Divider` | 排列、分组、枚举或展开补充内容 |
| 文本与媒体 | `Heading`、`Text`、`Markdown`、`CodeBlock`、`Image`、`Icon`、`Avatar`、`Badge` | 解释、配图、身份和状态 |
| 数据展示 | `Value`、`Progress`、`Table`、`BarChart`、`LineChart` | 显示计算结果、精确数值、完成度、分类比较和趋势 |
| 输入与操作 | `Button`、`Input`、`Textarea`、`Checkbox`、`Switch`、`Select`、`RadioGroup`、`SegmentedControl`、`Slider`、`Stepper` | 文本输入、单选、开关、连续调节、精确增减和动作 |

选择时先看用户要完成什么。少量互斥选项可以直接平铺为单选组，切换几种并列模式可以用分段控件，选项较多或空间有限时使用下拉菜单。预算人数用步进器，温度范围用滑块。读者需要精确查数用表格，需要比较类别或观察变化时再用图表。

## Select 的展开态

参考 [Select 的选项样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Select/Select.module.css)、[菜单令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css)和 [WAI-ARIA 单选组合框示例](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)。项目保留字符串选项和 `select` 事件，使用页面内弹层控制展开时的实际外观。

- 默认字号下，菜单圆角 12px、内距 6px，选项垂直内距 6px、水平内距 8px，文字 14px、行高 20px。勾选槽固定 16px，切换选项时文字左边缘不跳动。窄屏增大可点击区域。
- 对勾表示当前已提交的值，背景强调当前候选项。方向键移动候选项，Home 和 End 定位首尾。Enter、空格确认，Tab 确认并继续焦点导航。Escape 或点击外部取消。重复选中原值不增加事件次数。
- 浮层跟随触发器宽度，根据视口空间决定展开方向。长列表在菜单内滚动，键盘高亮项保持可见。禁用时不能打开菜单。

## 组合与边界

1. [松饼食谱](../fixtures/recipe.json)用一个滑块驱动七个用量，验证一对多更新、精度和往返。
2. [温度换算](../fixtures/temperature.json)用相同的数值读取机制验证倍率和偏移量。
3. [出行预算](../fixtures/trip.json)将本地图片、徽标、人数步进器、折叠明细和总价组合起来。费用是演示数据。每人 80 元车费、38 元午餐和 50 元门票，总价与明细均随人数重新计算。

图片只能引用本地 `alpine` 和 `coast` 资源，图标只能从清单选取。当前图表显示单组非负数据。地图、图片搜索、视频和带外部副作用的操作需要权限与资源管理，当前不通过节点开放。具体字段见[契约说明](../fixtures/README.md)。
