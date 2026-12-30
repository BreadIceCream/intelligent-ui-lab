# 基础组件选型与组合

[Shared 组件目录](../packages/protocol/src/component-metadata.ts)登记了 56 种类型。[属性参考](component-reference.md)列出每种类型的字段、枚举、默认值和可绑定范围。选择组件时先确定用户需要阅读、比较或修改什么，再决定布局。

[组件分组](../packages/protocol/src/component-groups.ts)同时维护侧栏的五个类别和模型可查阅的十四个主题。新增组件时登记一次归属，再核对页面、首轮索引和按需返回的字段。使用方法见[组件文档查询](../apps/server/README.md#responses-请求与指令)。

## 按任务选择组件

| 使用场景 | 注册类型 | 如何选择 |
| --- | --- | --- |
| 排列与容纳 | `Box`、`Row`、`Grid`、`Card`、`List`、`Stack`、`Spacer`、`ScrollArea`、`AspectRatio`、`Divider` | 方向与换行可变时用堆叠，弹性空位分隔工具和读数。固定比例放预览，长列表在区域内滚动 |
| 切换与补充说明 | `Disclosure`、`Carousel`、`Tabs`、`Tooltip`、`Popover`、`Dialog` | 同级面板用标签，不打断阅读的短解释用提示。可操作的浮层用弹出面板，需要暂时独占焦点时才用对话框 |
| 内容与媒体 | `Heading`、`Text`、`Markdown`、`CodeBlock`、`Formula`、`Image`、`Icon`、`Avatar` | 标题表达层级。需要可读的源文或数学排版时使用对应的独立视图 |
| 状态与反馈 | `Badge`、`Progress`、`Spinner`、`Skeleton`、`Alert` | 进度有明确数值时显示进度条，等待中保留内容占位，异常附具体操作提示 |
| 读数与数据 | `Value`、`Table`、`BarChart`、`LineChart`、`AreaChart`、`ScatterChart`、`DonutChart`、`Diagram`、`GeoMap` | 表格适合逐行比较和排序，折线与面积图适合趋势，散点适合比较两组数值的关系。环图展示占比，图解展示连接，地图用离线轮廓 |
| 编辑与选择 | `Input`、`NumberInput`、`Textarea`、`Checkbox`、`Switch`、`Select`、`Combobox`、`MultiSelect`、`RadioGroup`、`SegmentedControl`、`Slider`、`RangeSlider`、`Stepper`、`DatePicker` | 输入精确数字、调整上下限、搜索单选或组合筛选时选用相应的受控输入 |
| 操作与条件 | `Button`、`CopyButton`、`Link`、`Show` | 回调更新回答状态，复制与链接由用户主动触发 |

汇总读数使用 `Value`。例如 `<Value value={remainingDays} unit="天" tone="accent" />` 用主题强调色标出剩余天数，数值、精度与单位照常计算和展示。图表数据可绑定派生数组，例如 `values={[64, rate]}`，表格可绑定筛选与映射后的字符串矩阵。

## 组合优先

优先组合现有原语。只有可复用的行为、语义或平台能力无法通过现有组件表达时，才扩展目录。每种注册类型都要提供[默认和自定义预设](../fixtures/primitives.ts)，在相同数据下对照外观并验证交互。

1. [松饼食谱](../fixtures/recipe.json)用一个滑块驱动七个用量，验证一对多更新、精度和往返。
2. [温度换算](../fixtures/temperature.json)用相同的数值读取机制验证倍率和偏移量。
3. [出行预算](../fixtures/trip.json)将本地图片、徽标、人数步进器、折叠明细和总价组合起来。费用是演示数据。每人 80 元车费、38 元午餐和 50 元门票，总价与明细均随人数重新计算。
4. [手冲实验筛选](../fixtures/brew-experiment.ts)让筛选和排序同时更新统计、表格与散点图。
5. [实验评估](../fixtures/evaluation.md)把输入、分段选择、清单、图表、复制与重置组合成一个可操作的界面。
6. [山野咖啡节](../fixtures/coffee-festival.cfg)将票价、预算、趋势、现场安排与筹备清单组合在一个工作台里。报名人数和票价同时驱动预计收入，复制时读取最新状态。

需要增删和重排时，在容器中以数组生成[带稳定键的子树](../packages/runtime/README.md#动态视图与结构化状态)。少量预定义视图可用 `Show` 切换，隐藏会卸载子树并关闭临时浮层，回答级状态保留。

## 受控选择与区间

输入控件可以读状态或派生值。例如选择器用 `value={options.includes(choice) ? choice : options[0]}` 和 `onChange={setChoice}` 配对。选项改变时先显示有效选项，用户重新选择时才写回。选项须非空。数值控件若用 `value={n * 2}` 展示重量，则用 `onChange={v => setN(v / 2)}` 写回份数。

单选也可以提交和标签不同的值。用 `options={[{label:"短片（8 秒）",value:"8"},{label:"长片（12 秒）",value:"12"}]}`，状态初值写成 `"8"`。点击长片后事件值为 `"12"`，可以直接用 `Number` 转成数字。所有选项需采用同一种记录形状，值必须唯一。

- `RangeSlider` 的值是两个有序端点。`MultiSelect` 的值是唯一且属于当前选项的字符串数组，空数组表示全部取消。
- `Tabs` 的选项与直接子节点一一对应。只有活动面板包含可操作内容。需要动态生成行时，把列表放在面板内。面板切换不会重置回答状态。
- `Table` 的表头和单元格默认起始对齐。用 `columnAligns` 将需要按位比较的数值列设置为末端对齐。启用 `sortable` 后，点击列头依次按升序、降序、原序显示，排序只作用于本地展示。
- `NumberInput`、`RangeSlider`、`Combobox`、`MultiSelect`、`Tabs` 和交互浮层使用 [Base UI](https://base-ui.com/react/overview/quick-start) 原语与项目主题令牌。键盘检查参考 WAI 的[组合框](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)、[双滑块](https://www.w3.org/WAI/ARIA/apg/patterns/slider-multithumb/)、[标签面板](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)和[模态对话框](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)模式。

## 标题和字段归属

`Card.title` 是可绑定的非空文本。标题从 `h2` 开始，嵌套的有标题卡片逐级递进到 `h6`。省略 `title` 时不占位置，也不会增加后代卡片的标题层级。需要自定义排列时，可省略 `title`，在卡片中组合 `Heading`、`Row` 和其他内容。`Heading` 默认渲染为 `h2`，显式 `level` 只接受 1–3。Markdown 的六级标题使用自身的排版层级。[卡片实现](../packages/components/src/content.tsx) · [标题实现](../packages/components/src/layout.tsx)

每个组件只接受自己声明的属性。比如 `Dialog.title` 必填，`Card.title` 可选，`Box` 没有 `title`。严格入口按目录校验。流式处理错放字段时，只有该属性在各组件中均为同一取值域的可选纯外观字段，且值为合法字符串枚举或布尔字面量，才会在容器上省略并记录原文位置。未知名称、行为、资源、事件和动态表达式仍按原约束校验。[编译器说明](../packages/compiler/README.md)

## 资源和交互边界

- 图片使用随应用打包的 `alpine`、`coast`。加载时保留比例，失败时显示替代文字。按钮的 `icon` 和 `Icon.name` 使用[本地图标目录](component-reference.md#icon)。独立图标还可用路径绘制。
- `GeoMap` 用经纬度在离线轮廓上标记地点，采用等距圆柱投影并在反经线裁切，适合展示位置分布。[Natural Earth 陆地轮廓](https://github.com/topojson/world-atlas)
- `Link` 使用静态 HTTPS 地址并显示目标主机。`CopyButton` 由用户点击触发，反馈复制成功或失败。受控组件通过各自的事件传递载荷，业务计算和状态更新交给运行时。
- 日期使用 `YYYY-MM-DD`。`Formula` 通过 KaTeX 排版，超过 2048 个 UTF-16 码元时保留原文。`CodeBlock` 和普通 Markdown 代码示例只作展示。[公式实现](../packages/components/src/Formula.tsx)

### 自绘图标

`Icon` 在预置名称 `name` 和标准 [SVG 路径](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/d) `d` 中选择一个。两个入口都需要 `label`。例如[山野咖啡节](../fixtures/coffee-festival.cfg)把山峰和咖啡杯画在同一个图标里。

```jsx
<Icon label="位置" name="location" />
<Icon label="林间营地" d="M3 20 12 4l9 16H3ZM9 20l3-6 3 6" color="accent" tile />
```

- 自绘路径和可选的 `viewBox` 用静态字符串。默认坐标系为 `0 0 24 24`，宽高为 1–8192。路径可包含多条子路径、曲线或圆弧，最多 4096 个字符、256 条命令，参数和换算后的坐标绝对值不超过 8192。
- 默认线宽 1.75。`fill="currentColor"` 用当前主题色填充，此时省略线宽即可去掉描边。需要时可同时指定 `strokeWidth`。颜色、大小和背景可绑定状态。
- 仅传几何数据。不能输入整段 SVG、HTML、任意色值、远程地址或浏览器事件。按钮继续使用预置图标。[几何校验](../packages/protocol/src/icon-geometry.ts)

## 读数与业务复制

`Value` 在应用倍率和偏移后格式化读数。省略 `precision` 时，整数保持整数，非整数四舍五入到两位小数。显式设置 0–6 时固定显示对应位数，整数也可补零。百分号表示当前数值的单位，不执行比例换算。[数值格式](../packages/components/src/format-number.ts) · [读数渲染](../packages/renderer-react/src/tree-renderer.tsx)

业务复制使用同一回答树中当前可见的读数。合法 JSON 保留原有结构、键、缩进和字符串字段，数值仍为数字。普通文本识别带单位、前缀或明确标签的读数，也可处理单独数值。多个精度互相冲突时保留原值。缺少明确精度的 JSON 数字只在能确认二进制浮点尾差时收敛。[业务复制实现](../packages/components/src/copy-numbers.ts) · [复制作用域](../packages/components/src/copy-scope.tsx)

业务报告可用 JSON 字符串保存日期和编号。长整数和可识别的用户录入值保持原值。检查器逐字复制所选源码，脱敏摘要按统计字段导出，完整回放保留实际事件和数值精度。[记录与回放](model-evaluation.md#页面检查器与本地回放)

## 默认视觉规范

只传内容、数据和必要事件时，组件应可读、可操作，并适应明暗主题和窄屏。模型可选语义属性，具体样式由客户端实现。[主题令牌](../packages/design-system/src/styles.css) · [组件源码](../packages/components/src/)

| 维度 | 本项目的基准 | 设计参考 |
| --- | --- | --- |
| 字体与层级 | 正文使用系统无衬线字体和平台中文字形，代码使用系统等宽字体。正文 16/24、小号正文 14/20、辅助文字 12/18。标题令牌含 32/40、24/30、20/28、18/26、16/24，标题基准字重为 600 | [字体与语义令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-semantic.css) |
| 颜色与焦点 | 浅色正文、次要文字和次级表面用 `#0d0d0d`、`#5d5d5d` 和 `#f7f7f8`，深色用 `#fff`、`#afafaf` 和 `#19191b`。指针操作使用控件的按下反馈，键盘导航显示焦点轮廓。普通文字对比度目标至少为 4.5:1 | [基础色阶](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-primitive.css) · [无障碍指南](https://developers.openai.com/plugins/concepts/ui-guidelines#accessibility) |
| 布局与图标 | 基础间距 4px，常用 8、12、16、20、24px。标签按行对齐，表格数值使用等宽数字。导航图标用与文字对齐的单色轮廓，品牌图标放在工具栏 | [布局与图标指南](https://developers.openai.com/plugins/concepts/ui-guidelines#visual-design-guidelines) |
| 控件与动效 | 圆角、间距、悬停、按下、焦点和禁用状态使用设计令牌。窄屏或粗指针下的控制尺寸令牌为 44px。短过渡基准为 140ms，系统减少动态效果时设为 0 | [控件令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css) · [滑块样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Slider/Slider.module.css) |

对比策略借鉴 Apple 对系统辅助偏好的处理。浏览器报告增强对比度时，加强输入边界、开关圆钮与轨道、滑轨和选中状态轮廓，保持布局尺寸。重要位置的指示和增强模式下的关键边缘以相邻颜色 3:1 为专项检查目标。系统强制颜色模式使用各控件的系统颜色规则。[主题实现](../packages/design-system/src/styles.css) · [对比度取舍](../openspec/changes/archive/2026-12-28-refine-control-contrast-and-motion/design.md)

下面的字号为默认根字号下的 CSS 像素，实现用 `rem` 随用户字号缩放。

| 场景 | 从高到低的字号 |
| --- | --- |
| 单项卡片预览 | 组件介绍 32 → 外层卡片标题 20 → 正文 16 |
| 独立 `Heading` | 一级 32，二级或默认 24，三级 18 |
| 出行预算 | 回答主标题 24 → 折叠标题 20 → 费用名称和金额 16 → 单位 12 |
| 嵌套折叠 | 外层标题 20 → 内层标题 18 → 正文 16 |
| 食谱 | 回答主标题 24 → 食材分组 18 → 食材名和用量 16 |
| 表格 | 表格标题 20 → 列标题 15 → 单元格 14 |
| 柱状图与折线图的数据明细 | 图表标题 18 → 读数 16 → 数据标签 14 → 单位 12 |

每深入一层折叠面板，默认标题超出 16px 正文的字号增量减半。独立 Markdown 的六级标题依次为 24、22、20、19、18、17，折叠区域内按所在层级缩小增量。有标题的嵌套卡片也逐级减小标题。窄屏按内容重排，表格、图集和代码在组件内滚动。[排版实现](../packages/components/src/styles.css) · [卡片、折叠和表格样式](../packages/components/src/content.css)

### 圆角与间距

默认根字号下，输入、选择、步进和日期字段使用 10px 圆角。操作按钮与字段通过轮廓区分。外层卡片和菜单为 16px，内层卡片为 12px。未指定底色和边框的嵌套卡片用浅底分组。摘要读数可在窄屏并排，放大文字或空间不足时换行。滑块用填色标明范围，键盘焦点只标在读数上。

### 自定义外观

从默认值开始，只传达布局或含义确实需要改变的部分。下表给出通用规则，具体可用字段以[组件参考](component-reference.md)为准。

| 目标 | 可用设置 | 省略时的行为 |
| --- | --- | --- |
| 分别调整两轴 | `paddingX`、`paddingY` 覆盖 `padding` 的对应轴，`rowGap`、`columnGap` 覆盖 `gap` 的对应轴 | 保留其余轴。间距依次为 none、xs、sm、md、lg、xl，对应默认根字号下的 0、4、8、16、24、32px |
| 分配剩余空间 | 弹性布局子项设置 `grow`。Row 与 Stack 还可以按基线对齐、拉伸或用 `justify` 分散排列 | 各组件保留自身宽高和换行规则 |
| 强调或辨认状态 | 标题和正文支持字重与主题色，正文可用 `italic` 和 `decoration`。按钮可分别设置 `tone` 与 `variant` | 保持语义字号和主题对比度。外观颜色不改变权限、交互或状态 |
| 指定圆角 | `radius` 的 none、sm、md、lg、xl 分别对应 0、8、12、16、24px | 按角色决定，包括嵌套卡片、字段和菜单各自的默认形状 |
| 补充输入信息 | `description` 放置说明。Input 和 Textarea 的 `inputMode` 提示系统使用数字、邮箱等键盘 | 仍返回字符串。需要数值时使用 NumberInput |
| 比较与核对数据 | Table 可设 `border` 和 `verticalAlign`。横向柱用 `orientation="horizontal"`。趋势图可改 `showDots`、`strokeWidth`，散点图可改 `pointSize` | 保持图表和表格的数据顺序与数值。支持明细的组件可用 `defaultOpen` 设置初始状态，后续开合由用户决定 |

布局词汇参考 [Radix Flex](https://www.radix-ui.com/themes/docs/components/flex) 和 [Chakra 间距](https://www.chakra-ui.com/docs/styling/style-props/spacing)。项目使用有限的选项，不能传任意 CSS、HTML、类名或浏览器事件。

### 阅读图表

- 趋势图和超过四项的柱状图直接给出当前读数，点按或悬停查看指定值。短柱图直接显示全部读数。键盘可用方向键、Home 和 End 浏览。
- 散点图将焦点保留在图上，读数显示点名和两轴数值。指针预览最近点，点按可保留读数。展开“查看数据”可以逐条核对。图形内的选择不触发业务事件。
- 流程图的“查看连线”按起点和终点列出关系。悬停或用 Tab 聚焦可在图上定位，点击或按 Enter 固定标记，再次激活解除。收起后清除标记。密集图形可在图内滚动。
- 环形图保留零值分类，地图的编号对应下方地点和坐标。图表与表格共享回答中的最新业务数据。[图表实现](../packages/components/src/charts.tsx) · [流程图实现](../packages/components/src/diagram.tsx)

## Select 的展开态

参考 [Select 的选项样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Select/Select.module.css)、[菜单令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css)和 [WAI-ARIA 单选组合框示例](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)。项目保留字符串选项和 `select` 事件，使用页面内弹层控制展开时的实际外观。

- 默认根字号下，菜单圆角 16px、内距 6px，选项垂直内距 4px、水平内距 10px，文字 14px、行高 20px。勾选槽固定 16px，切换选项时文字左边缘不跳动。选项最小高度为 32px，粗指针或窄屏下为 44px。[菜单样式](../packages/components/src/select.css)
- 对勾表示当前已提交的值，背景强调当前候选项。方向键移动候选项，Home 和 End 定位首尾。Enter、空格确认，Tab 确认并继续焦点导航。Escape 或点击外部取消。重复选中原值不增加事件次数。
- 浮层默认跟随触发器宽度。模型实验输入框中的菜单至少留出 14rem 显示完整选项，窄屏以视口可用宽度为限。展开方向随可用空间调整，长列表在菜单内滚动，键盘高亮项保持可见。禁用时不能打开菜单。

## 选型依据

[OpenAI 工程原文](https://openai.com/index/how-we-built-intelligent-ui/)以 `box` 和 `text` 说明低层组件的粒度，并展示了配方换算、勾选清单、图片和数据可视化等场景。文章没有给出完整的内部注册表或每个组件的字段。下表是本项目的设计清单，数量不能用来推断 ChatGPT 内部组件总数。

| 参考 | 对项目的影响 | 适用边界 |
| --- | --- | --- |
| [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 公开组件目录](https://github.com/openai/apps-sdk-ui/blob/main/AGENTS.md) | 采用统一的组件默认值，为选择、表单、图片、徽标和代码展示提供独立入口 | 这是面向 ChatGPT 应用开发者的设计资源。组件同名也不保证契约与内部实现相同 |
| [Disdjj 对 Intelligent UI 的分析](https://github.com/Disdjj/intelligent-ui-demo/blob/main/ANALYSIS.md) | 区分可复用的布局、内容、数据节点与依赖宿主服务的业务组件 | 社区观察受样本与客户端版本限制。本文不把其推测的数量或实现协议当作官方规范 |
| [Thesys 的 Open Intelligent UI](https://github.com/thesysdev/open-intelligent-ui) | 借鉴其按布局、输入、媒体和数据组织能力的思路。把表格与图表用于不同问题，让组合样本共享基础组件 | 这是独立的开源实现。项目沿用自己的 UI 树与校验流程 |

### 常见界面的组件组合

按交互目标选择组件。先确定用户能看见和操作的内容，再选择承载数据的组件，最后按需调整语义属性。下表使用本项目的组件契约。可在[实验评估示例](../fixtures/evaluation.md)中查看指标、预算、清单与分析视图如何共享状态。

| 场景 | 可观察的细节 | 可用组合 | 关键语义属性 |
| --- | --- | --- | --- |
| 指标概览 | 彩色方形图标、状态点、细边指标、突出的数字 | `Row` + `Icon` + `Heading` + `Badge`，`Grid` 内放 `Card` + `Value` + `Progress` | `tile`、`dot`、`emphasis`、`prefix`、`unit`、`tone`、`showLabel` |
| 参数配置 | 胶囊输入框、并排选择器、分段选项、滑杆右侧读数 | `Input` + `Grid` + `Select` + `SegmentedControl` + `Slider` | `size`、`step`、`prefix`、`unit`、`showBounds` |
| 任务进度 | 圆形勾选、次级说明、淡绿反馈、分色进度条 | `Checkbox` + `Divider`，`Box` 内放 `Icon` 与 `Text`，多个 `Progress` 共用刻度 | `description`、`surface`、`tone`、`size` |
| 费用构成 | 环心总计与旁置图例，零值仍有名称 | `DonutChart` 计算合计，外层用 `Show` 切换 | `labels`、`values`、`unit`、`size` |
| 分支流程 | 分层节点、箭头分支并汇合 | `Diagram` 以节点和边描述流程 | `levels`、`edges`、`tone` |
| 选项菜单 | 浮层与触发器等宽，左侧对勾，选中项浅底 | `Select` 管理展开、键盘和选中状态 | `options`、`value`、`size` |
| 数据对照 | 无外框表格、数字列右对齐、清单勾选后划线 | `Table` + `Row` + `Badge` + `Progress` + `Checkbox` | `columnAligns`、`emphasisColumn`、`density`、`strikeThrough` |
| 日期与操作 | 日历图标、月份导航、圆形选中态、复制操作 | `DatePicker` + `Textarea` + `Row` + `Button` + `CopyButton` | `min`、`max`、`size`、`label`、`variant`、`disabled` |
| 多行备注 | 多行输入、浅灰提示、约 10px 圆角 | `Textarea` | `placeholder`、`rows`、`monospace` |
| 图片浏览 | 4:3 图片、标题和副标题构成横滑图集 | `Carousel` 包裹 `Box`，内部使用 `Image` + `Text` | `columns`、`gap`、`aspectRatio`、`fit`、`radius` |
| 趋势对比 | 对齐的双折线与网格，同一横坐标下比较读数 | `LineChart` 增加比较数据 | `seriesName`、`compareName`、`compareValues`、`unit`、`showGrid` |
| 技术说明 | 代码、居中分式、实体名称 | `CodeBlock` 展示，`Textarea` 与 `CopyButton` 绑定同一状态，`Formula` 排版，`List` 内放 `Link` | `language`、`wrap`、`monospace`、`inline`、`href` |

## 如何复验

在组件库切换默认和自定义预设，从检查器核对内容和事件是否一致，再比较明暗主题、窄屏排版与键盘焦点。在「组合示例」选择「手冲实验筛选」，默认 6 组、平均 84.8 分。把水温下限从 90°C 调到 92°C 后剩 4 组。重置并核对散点图和表格恢复 6 组。[手冲样本](../fixtures/brew-experiment.ts) · [浏览器用例](../tests/e2e/foundational-primitives.spec.ts)

在 `/#lab` 将实验任务数从 100 调到 110，预计成本应从 16.80 美元变为 18.48 美元。选择日期、勾选准备项并切换分析视图，核对读数和复制摘要是否随输入更新。样例入口和派生文件的维护命令见[样例说明](../fixtures/README.md#维护与验证)。[实验评估源文](../fixtures/evaluation.md) · [浏览器用例](../tests/e2e/visual-primitives.spec.ts)
