# Design

## Context

JSX 和静态树已有共同的组件目录，校验器仍重复列出通用标量。React 适配层还逐字段挑选并组装新的同形对象。目录扩展成本与漏传风险一起增加。参考 [Radix Flex](https://www.radix-ui.com/themes/docs/components/flex)、[Radix Text](https://www.radix-ui.com/themes/docs/components/text)、[Chakra 间距](https://www.chakra-ui.com/docs/styling/style-props/spacing) 和 [Mantine 图表](https://mantine.dev/charts/line-chart/)，采用用户和模型都熟悉的词义。保留现有简短枚举，具体像素和色值由 Client 决定。

## Goals / Non-Goals

用基础选项覆盖响应式布局、主次读数、表单说明、操作强调和数据探索。保留强默认样式。纯逻辑的 Show 负责显隐，无额外包裹或样式。保持 56 个组件，暂不调整生成指令策略或引入模型工具。

## Decisions

1. Shared 从字段定义读取基本域，按组件预先生成复用的校验信息。只接收普通数据，先核准字段、默认值、基础类型与枚举，再验证资源、事件、数组及相互关系。保持静态树与 JSX 的既有差异。外观可恢复性单独声明。
2. Client 将已验证属性传给明确注册的 React 组件，宿主元素仍逐项构造。只有状态事件及派生值需要适配。不得把来自模型的对象直接展开在 DOM 或第三方控件上。输入组件的说明参与可访问描述，不取代名称。用户更改数值，运行时仍按原类型提交，视觉绑定随本次快照刷新。
3. 新增属性作为可选覆盖，避免给未指定样式的旧记录物化一组冗余值。视觉默认值依元素角色和宽度决定。容器使用 paddingX、paddingY、rowGap、columnGap、grow、justify 和受限的尺寸档位，单轴设置优先。排版支持 bold、italic 和 decoration。用受控的 tone、color、surface 选择主题，保留进度、分隔线等语义差异。按钮、输入、通知、图像和列表按用途选用圆角、强调和提示。
4. 既有图表允许修改方向、数据点、描边、明细起始展开、合计与比例。流程节点支持间距和圆角。图形省略设置时仍可操作，明细中的原值与单位始终可访问。

## Risks / Trade-offs

属性增加会扩大自动生成的组件目录。单独在下一轮指令实验中测量，不能靠遗漏属性缩短说明。扩展前先声明合法新值，原先用作负例的 xl 间距、bold、danger 文字、accent 徽标、warning 图形等转为正例，同时用相邻非法值验证原拒绝原因、位置和恢复，防止降低标准。对照双预设、动态绑定、触控、强制色及组合计算。无额外模型请求或权限变化。
