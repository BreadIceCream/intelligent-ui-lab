# 基础组件选型与组合

[Shared 组件目录](../packages/protocol/src/component-metadata.ts)登记了 56 种类型。[属性参考](component-reference.md)列出各类型的 JSX 字段、默认值、绑定规则及静态树的差异。

[组件分组](../packages/protocol/src/component-groups.ts)定义侧栏的五个类别和模型可查阅的十四个主题。新增组件时登记一次归属，再核对侧栏、首轮索引和按需返回的字段。[组件文档查询](../apps/server/README.md#responses-请求与指令)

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

## 组合优先

优先组合现有原语。需要表达目录缺少的可复用行为、语义或平台能力时扩展目录，并提供默认和自定义预设，用相同数据对照外观并验证交互。[组件预设](../fixtures/primitives.ts) · [组合样例](../fixtures/README.md#按用途选样)

需要增删和重排时，在容器内从集合生成子树，为每项提供稳定的业务键。少量预定义视图可用 `Show` 切换，隐藏会卸载子树并关闭临时浮层，回答级状态保留。[动态视图与结构化状态](../packages/runtime/README.md#动态视图与结构化状态)

图表可绑定派生数组，例如 `values={[64, rate]}`。表格可绑定筛选和映射后的字符串矩阵。需要共享数据时，从同一组状态计算摘要、表格与图表。启用 `Table.sortable` 后，列头按升序、降序、原序切换，排序只作用于表格展示。需要按位比较的数字列可用 `columnAligns` 设为末端对齐。[手冲实验筛选](../fixtures/brew-experiment.ts)

## 受控选择与区间

输入控件可以读状态或派生值。选项联动时，字符串选项可用 `value={options.includes(choice) ? choice : options[0]}` 显示有效值，并用 `onChange={setChoice}` 写回用户的选择。数值控件若用 `value={n * 2}` 展示重量，则用 `onChange={v => setN(v / 2)}` 写回份数。

选项集合须非空，同一集合使用非空字符串或 `{ label, value }` 记录，值须唯一。需要区分显示文字和提交值时可用 `options={[{label:"短片（8 秒）",value:"8"},{label:"长片（12 秒）",value:"12"}]}`，状态初值写成 `"8"`。选择长片时回调接收 `"12"`，可用 `Number` 转成数字。[选项校验](../packages/protocol/src/choice-options.ts)

- `RangeSlider` 的值是两个有序端点。`MultiSelect` 的值是唯一且属于当前选项的字符串数组，空数组表示全部取消。
- `Tabs` 的选项与直接子节点一一对应。只有活动面板包含可操作内容。需要动态生成行时，把列表放在面板内。面板切换不会重置回答状态。
- `NumberInput`、`RangeSlider`、`Combobox`、`MultiSelect`、`Tabs`、`Tooltip`、`Popover` 和 `Dialog` 使用 Base UI 原语与项目主题令牌。键盘检查参考 WAI 模式。[Base UI](https://base-ui.com/react/overview/quick-start) · [组合框](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) · [双滑块](https://www.w3.org/WAI/ARIA/apg/patterns/slider-multithumb/) · [标签面板](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) · [模态对话框](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

## 标题和字段归属

`Card.title` 是可绑定的非空文本。标题从 `h2` 开始，嵌套的有标题卡片逐级递进到 `h6`。省略 `title` 时不占位置，也不会增加后代卡片的标题层级。需要自定义排列时，可省略 `title`，在卡片中组合 `Heading`、`Row` 和其他内容。`Heading` 默认渲染为 `h2`，显式 `level` 只接受 1–3。Markdown 的六级标题使用自身的排版层级。[卡片实现](../packages/components/src/content.tsx) · [标题实现](../packages/components/src/layout.tsx)

严格入口按组件声明校验属性。`Dialog.title` 必填，`Card.title` 可选，`Box` 只接收自身的布局与外观字段。流式编译对错放到容器的属性应用外观恢复。属性在目录中的全部声明须为同一取值域的可选纯外观属性，给定值须是合法的字符串枚举或布尔字面量。满足条件时省略属性并记录原文位置。普通的静态 `className` 类名列表也会省略。其余属性按编译约束校验。[外观恢复实现](../packages/compiler/src/attributes-recovery.ts)

## 资源和交互边界

- 图片使用随应用打包的 `alpine`、`coast`。加载时保留比例，失败时显示替代文字。按钮的 `icon` 和 `Icon.name` 使用[本地图标目录](component-reference.md#icon)。独立图标还可用路径绘制。
- `GeoMap` 用经纬度在离线轮廓上标记地点，采用等距圆柱投影并在反经线裁切，适合展示位置分布。[Natural Earth 陆地轮廓](https://github.com/topojson/world-atlas)
- `Link` 使用静态 HTTPS 地址并显示目标主机。`CopyButton` 由用户点击触发，反馈复制成功或失败。受控组件通过各自的事件传递载荷，业务计算和状态更新交给运行时。
- 日期使用 `YYYY-MM-DD`。`Formula` 通过 KaTeX 排版，超过 2048 个 UTF-16 码元时保留原文。`CodeBlock` 和普通 Markdown 代码示例只作展示。Markdown 由 React Markdown 和 remark-gfm 排版，支持表格、删除线、脚注和只读任务列表。宽表可单独横向滚动。链接与图片保留文字，原始 HTML 不执行。需要可排序的数据列时使用 `Table`。[公式实现](../packages/components/src/Formula.tsx)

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

`Value` 在应用倍率和偏移后格式化读数。省略 `precision` 时，整数保持整数，非整数四舍五入并显示两位小数。显式设置 0–6 时固定显示对应位数，整数也可补零。`unit="%"` 直接添加百分号，输入采用百分数刻度。例如 `value={77}` 显示 `77%`。`tone="accent"` 用主题色强调读数。[数值格式](../packages/protocol/src/display-number.ts) · [读数渲染](../packages/renderer-react/src/tree-renderer.tsx)

`CopyButton` 逐字复制 `text`。生成业务报告时，JS 计算可用 `formatNumber(amount, precision)` 格式化指定读数，并把同一 `precision` 传给 `Value`。文本可拼接单位和前缀。若 JSON 金额需要保持数值类型，先将该字段转为 `Number(formatNumber(amount, precision).replaceAll(',', ''))`，再用 `JSON.stringify` 序列化整个对象。[复制实现](../packages/components/src/primitives.tsx)

业务报告可用 JSON 字符串保存日期、长编号和用户原文。检查器逐字复制所选源码，脱敏摘要按统计字段导出，完整回放保留实际事件和数值精度。[记录与回放](model-evaluation.md#页面检查器与本地回放)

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

`Select` 使用页面内弹层，统一菜单外观和键盘操作。选项可用字符串或 `{ label, value }` 记录，`select` 事件传递已提交的字符串值。[选项样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Select/Select.module.css) · [菜单令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css) · [WAI-ARIA 单选组合框](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)

- 默认根字号下，菜单圆角 16px、内距 6px，选项垂直内距 4px、水平内距 10px，文字 14px、行高 20px。勾选槽固定 16px，切换选项时文字左边缘不跳动。选项最小高度为 32px，粗指针或窄屏下为 44px。[菜单样式](../packages/components/src/select.css)
- 对勾表示已提交的值，候选项有高亮。方向键移动候选项，Home 和 End 定位首尾，也可输入选项标签的前缀。Enter 或空格确认，Tab 确认并继续焦点导航。Escape 或点击外部取消。仅选中不同值时派发事件。
- 浮层默认跟随触发器宽度。模型实验输入框中的菜单至少留出 14rem 显示完整选项，窄屏以视口可用宽度为限。展开方向随可用空间调整，长列表在菜单内滚动，键盘高亮项保持可见。禁用时不能打开菜单。

## 选型依据

OpenAI 的工程文章以 `box` 和 `text` 说明低层组件的粒度，并展示了配方换算、勾选清单、图片和数据可视化等场景。本项目以这些场景校验组合能力，组件范围与字段以 Shared 的注册表为准。[OpenAI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)

| 参考 | 对项目的影响 | 适用边界 |
| --- | --- | --- |
| [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 公开组件目录](https://github.com/openai/apps-sdk-ui/blob/main/AGENTS.md) | 采用统一的组件默认值，为选择、表单、图片、徽标和代码展示提供独立入口 | 这是面向 ChatGPT 应用开发者的设计资源。组件同名也不保证契约与内部实现相同 |
| [Disdjj 对 Intelligent UI 的分析](https://github.com/Disdjj/intelligent-ui-demo/blob/main/ANALYSIS.md) | 区分可复用的布局、内容、数据节点与依赖宿主服务的业务组件 | 社区观察受样本与客户端版本限制。本文不把其推测的数量或实现协议当作官方规范 |
| [Thesys 的 Open Intelligent UI](https://github.com/thesysdev/open-intelligent-ui) | 借鉴其按布局、输入、媒体和数据组织能力的思路。把表格与图表用于不同问题，让组合样本共享基础组件 | 这是独立的开源实现。项目沿用自己的 UI 树与校验流程 |

### 常见界面的组件组合

实验评估台把指标、参数、清单和分析视图组合在一个回答里。任务数参与预算和复制摘要的计算，分析视图使用固定演示数据。[实验评估源码](../fixtures/evaluation.md) · [操作与预期](../fixtures/README.md#按用途选样)

| 场景 | 可观察的细节 | 可用组合 | 关键语义属性 |
| --- | --- | --- | --- |
| 指标概览 | 彩色方形图标、状态点、细边指标、突出的数字 | `Row` + `Icon` + `Heading` + `Badge`，`Grid` 内放 `Card` + `Value` + `Progress` | `tile`、`dot`、`emphasis`、`prefix`、`unit`、`tone`、`showLabel` |
| 参数配置 | 滑块输入任务数，成本与预算状态同步更新 | `Slider` + `Value` + `Badge` | `step`、`prefix`、`tone` |
| 任务进度 | 勾选后划线，已完成数量和进度同时更新 | `Checkbox` + `Badge` + `Progress` | `strikeThrough`、`tone`、`showLabel` |
| 分析视图 | 切换趋势、费用构成或分支流程 | `SegmentedControl` + `Show`，分别放置 `LineChart`、`DonutChart` 和 `Diagram` | `compareValues`、`values`、`levels`、`edges` |
| 日期与备注 | 编辑日期和备注，复制摘要或重置全组状态 | `DatePicker` + `Textarea` + `Row` + `Button` + `CopyButton` | `value`、`onChange`、`text`、`onClick` |
| 图片浏览 | 4:3 图片、标题和副标题构成横滑图集 | `Carousel` 包裹 `Box`，内部使用 `Image` + `Text` | `columns`、`gap`、`aspectRatio`、`fit`、`radius` |
| 技术说明 | 代码、居中分式、实体名称 | `CodeBlock` 展示，`Textarea` 与 `CopyButton` 绑定同一状态，`Formula` 排版，`List` 内放 `Link` | `language`、`wrap`、`monospace`、`inline`、`href` |

## 如何复验

在 `/#components` 切换组件的默认和自定义预设，从检查器核对内容与事件，再比较明暗主题、窄屏排版与键盘焦点。最后用组合样例核对读数、数据展示和复制结果是否随交互更新。[样例入口与预期](../fixtures/README.md#按用途选样) · [维护命令](../fixtures/README.md#维护与验证)
