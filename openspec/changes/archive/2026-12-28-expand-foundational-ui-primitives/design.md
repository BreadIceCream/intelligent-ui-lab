# Design

## Context

按验收标准中组件、交互、流式和真实模型章节，补齐模型难以从现有组件组合出的行为。v11 的 G16R3 把分钟单位写入选项、数值字符串写入状态，导致选择器无效。区间与多选还需要可核验的数组事件。提供可组合的基础能力和独立样本，保持生成代码在隔离引擎执行。

## Goals / Non-Goals

组件均能独立预览、自由组合与流式交互。共享领域约束，复用现有浏览器和 React 工具。范围不含多轮会话、任意网络资源、模型自定义 CSS 或按题内置业务公式。独立部署与开源工程化单独变更。

## Decisions

- 以现有组件库预览为入口。固定浅色背景 #fff、正文 #0d0d0d、次级文字 #5d5d5d、强调色 #0169cc、成功色 #006b34，深色和字号直接取主题令牌。系统字体，标签在上、值与单位对齐，下方呈现可复验的结果。窄屏顺序保留，图表配可读数据，不为每个原语重复包卡片。
- 用 Base UI 的控件、浮层和焦点原语承接成熟交互，React 受控属性与本地展示状态分离。Tabs 的每个选项对应一个面板，关闭或切走时不向不可见面板投递事件。固定尺寸选令牌。图表复用现有坐标、读数格式与无障碍数据视图，图片保护资源表。
- 选项为同质字符串数组或 {label,value} 记录数组，均使用字符串值。区间是两个有限数，多选是唯一且属于当前选项的字符串数组。先校验身份、载荷及资源，再由控制器派发，QuickJS 运行事件或计算，整树复核成功才提交。只有这些控件可以将对应的数组状态绑定到 value。静态、动态和回放遵守同一约束。
- 编译器只为 UI 选择项、受控属性引用和事件权限提供映射，不解释业务函数。选项记录按专用集合结构校验。保留原有限制、既有标量语义和费用边界。新增合成题覆盖 v11 的单位与显示问题，历史题库和原判定不变。
- 对新目录分别核对紧凑与展开说明。先对组件及组合做独立离线验收，再以最多三路并发做真实抽样。保持一次主请求，记录真实响应、回执、最后可用版本及可见值。

## Component interfaces

以下为跨端接线约定。Shared 的元数据与生成的属性参考给出完整规则和默认值。

- 单选和多选使用 `ChoiceOptions = string[] | ChoiceOption[]` 和 `ChoiceOption = {label:string, value:string}`，不混排。导出 `choiceOptions(options)` 统一取得标签和值。新集合名为 `option[]`。单选提交 `select` 字符串，`MultiSelect` 提交 `multiSelect` 字符串数组，`RangeSlider` 提交 `range` 两个有序有限数。数组类型分别为 `string[]` 与 `number[]`。
- 新输入均有 `label`、`value`、`onChange`、`disabled` 和可选 `size`。NumberInput 与 RangeSlider 提供 `min`、`max`、`step?`、`unit?`、`prefix?`，缺省范围同 Slider，RangeSlider 另有 `tone?`、`showBounds?`。Combobox 与 MultiSelect 增加 `placeholder?`。Tabs 为受控单选容器，`variant?` 可取 line 或 pill，`options` 各自对应一个直接子节点，面板内可包含动态列表。
- 布局容器为 Stack（direction 行 row 或列 column、gap、padding、align、justify、wrap），ScrollArea（label、height 为 sm/md/lg）和 AspectRatio（ratio 复用图片比例）。Spacer 接受 size、orientation、grow。Popover（label、可选 title 和 placement）与 Dialog（label、title、可选 description 和 size）为容器。Tooltip 为叶节点，有 label、content、可选 placement。placement 可取 top、bottom、left、right。
- Spinner 接受 label、可选 size 和 tone（neutral/accent）。Skeleton 接受 label、可选 lines（1 至 6）、size 和 animate。Alert 接受 content、可选 title 和 tone（neutral/info/success/warning/danger）。
- AreaChart 与 BarChart 同属性。ScatterChart 使用 label、labels、xValues、yValues 和可选 xLabel、yLabel、tone、showGrid，允许负数。Table 增加可选 sortable 布尔开关。Text 与 Icon 的 color 同步增加 accent、success、warning。Image 支持可选 loading（eager/lazy）与本地占位及失败态。
- 预置图标增加 plus、minus、search、filter、download、upload、trash、edit、send、user、users、mail、bell、globe、bookmark、lock、eye、arrow-right、arrow-left、chevron-down、check-circle、alert-circle、bar-chart、trending-up、sun、moon、zap、book、home、tag。

## Risks / Trade-offs

数组和对象扩大不可信输入面，必须检查稀疏数组、额外键、读取器、状态别名、写入范围及预算。浮层需要跨主题及移动端验收。新组件增加上下文和前端体积，测量成本并复用共享实现。不能从原始错误初值猜测有效业务数据。
