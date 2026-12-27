# 基础组件选型与组合

[Shared 组件目录](../packages/protocol/src/component-metadata.ts)登记了 39 种类型。[属性参考](component-reference.md)列出每种类型的字段、枚举、默认值和可绑定范围。选择组件时先确定用户需要阅读、比较或修改什么，再决定布局。

## 按任务选择组件

| 使用场景 | 注册类型 | 如何选择 |
| --- | --- | --- |
| 布局与分组 | `Box`、`Row`、`Grid`、`Card`、`List`、`Disclosure`、`Divider`、`Carousel` | 顺序内容用列表，横向比较用行或网格，补充细节用折叠面板，连续图文可用轮播 |
| 文字与媒体 | `Heading`、`Text`、`Markdown`、`CodeBlock`、`Formula`、`Image`、`Icon`、`Avatar`、`Badge` | 标题表达层级，徽标标注状态，代码和公式各有独立的展示规则 |
| 读数、图表与空间关系 | `Value`、`Progress`、`Table`、`BarChart`、`LineChart`、`DonutChart`、`Diagram`、`GeoMap` | 查明细用表格，比较类别用柱图，趋势可用双序列折线，占比用环图，流程和位置分别用示意图与地图 |
| 编辑与选择 | `Input`、`Textarea`、`Checkbox`、`Switch`、`Select`、`RadioGroup`、`SegmentedControl`、`Slider`、`Stepper`、`DatePicker` | 数量逐项增减用步进器，范围试算用滑块。少量互斥项可平铺，选项多时使用下拉框 |
| 操作与条件 | `Button`、`CopyButton`、`Link`、`Show` | 回调更新回答状态，复制与链接交给客户端处理，固定内容的显隐用条件容器 |

## 组合优先

优先组合现有原语。只有可复用的行为、语义或平台能力无法通过现有组件表达时，才扩展目录。每种注册类型都要提供[默认和自定义预设](../fixtures/primitives.ts)，在相同数据下对照外观并验证交互。

1. [松饼食谱](../fixtures/recipe.json)用一个滑块驱动七个用量，验证一对多更新、精度和往返。
2. [温度换算](../fixtures/temperature.json)用相同的数值读取机制验证倍率和偏移量。
3. [出行预算](../fixtures/trip.json)将本地图片、徽标、人数步进器、折叠明细和总价组合起来。费用是演示数据。每人 80 元车费、38 元午餐和 50 元门票，总价与明细均随人数重新计算。
4. [实验评估](../fixtures/evaluation.md)把输入、分段选择、清单、图表、复制与重置组合成一个可操作的界面。
5. 需要增删和重排时，在容器中以数组生成[带稳定键的子树](dynamic-views.md)。不要为每项业务发明一个新组件。

## 资源和交互边界

- 图片使用随应用打包的 `alpine`、`coast`。图标名称必须在[预置目录](component-reference.md#icon)内，可根据状态选择已登记图标。
- 地图使用离线地理轮廓和传入的经纬度。没有在线搜索、路径导航或任意远程图片加载。
- `Link` 只接受静态 HTTPS 地址，`CopyButton` 由用户点击触发。普通事件只传递控件载荷。业务计算和状态更新交给运行时。

## Select 的展开态

参考 [Select 的选项样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Select/Select.module.css)、[菜单令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css)和 [WAI-ARIA 单选组合框示例](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)。项目保留字符串选项和 `select` 事件，使用页面内弹层控制展开时的实际外观。

- 默认字号下，菜单圆角 12px、内距 6px，选项垂直内距 6px、水平内距 8px，文字 14px、行高 20px。勾选槽固定 16px，切换选项时文字左边缘不跳动。窄屏增大可点击区域。
- 对勾表示当前已提交的值，背景强调当前候选项。方向键移动候选项，Home 和 End 定位首尾。Enter、空格确认，Tab 确认并继续焦点导航。Escape 或点击外部取消。重复选中原值不增加事件次数。
- 浮层跟随触发器宽度，根据视口空间决定展开方向。长列表在菜单内滚动，键盘高亮项保持可见。禁用时不能打开菜单。

## 选型依据

[OpenAI 工程原文](https://openai.com/index/how-we-built-intelligent-ui/)以 `box` 和 `text` 说明低层组件的粒度，并展示了配方换算、勾选清单、图片和数据可视化等场景。文章没有给出完整的内部注册表或每个组件的字段。下表是本项目的设计清单，数量不能用来推断 ChatGPT 内部组件总数。

| 参考 | 对项目的影响 | 适用边界 |
| --- | --- | --- |
| [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 公开组件目录](https://github.com/openai/apps-sdk-ui/blob/main/AGENTS.md) | 采用统一的组件默认值，为选择、表单、图片、徽标和代码展示提供独立入口 | 这是面向 ChatGPT 应用开发者的设计资源。组件同名也不保证契约与内部实现相同 |
| [Disdjj 对 Intelligent UI 的分析](https://github.com/Disdjj/intelligent-ui-demo/blob/main/ANALYSIS.md) | 区分可复用的布局、内容、数据节点与依赖宿主服务的业务组件 | 社区观察受样本与客户端版本限制。本文不把其推测的数量或实现协议当作官方规范 |
| [Thesys 的 Open Intelligent UI](https://github.com/thesysdev/open-intelligent-ui) | 借鉴其按布局、输入、媒体和数据组织能力的思路。把表格与图表用于不同问题，让组合样本共享基础组件 | 这是独立的开源实现。项目沿用自己的 UI 树与校验流程 |

组件名称、属性和实际样式以本项目的代码为准。更多视觉取舍见[视觉规范与截图拆解](visual-primitives.md)。
