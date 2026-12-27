# 基础组件选型与组合

[Shared 组件目录](../packages/protocol/src/component-metadata.ts)登记了 56 种类型。[属性参考](component-reference.md)列出每种类型的字段、枚举、默认值和可绑定范围。选择组件时先确定用户需要阅读、比较或修改什么，再决定布局。

## 按任务选择组件

| 使用场景 | 注册类型 | 如何选择 |
| --- | --- | --- |
| 排列与容纳 | `Box`、`Row`、`Grid`、`Card`、`List`、`Stack`、`Spacer`、`ScrollArea`、`AspectRatio`、`Divider` | 方向与换行可变时用堆叠，弹性空位分隔工具和读数。固定比例放预览，长列表在区域内滚动 |
| 切换与补充说明 | `Disclosure`、`Carousel`、`Tabs`、`Tooltip`、`Popover`、`Dialog` | 同级面板用标签，不打断阅读的短解释用提示。可操作的浮层用弹出面板，需要暂时独占焦点时才用对话框 |
| 内容与媒体 | `Heading`、`Text`、`Markdown`、`CodeBlock`、`Formula`、`Image`、`Icon`、`Avatar` | 标题表达层级。需要可读的源文或数学排版时使用对应的独立视图 |
| 状态与反馈 | `Badge`、`Progress`、`Spinner`、`Skeleton`、`Alert` | 进度有明确数值时显示进度条，等待中保留内容占位，异常附具体操作提示 |
| 读数与数据 | `Value`、`Table`、`BarChart`、`LineChart`、`AreaChart`、`ScatterChart`、`DonutChart`、`Diagram`、`GeoMap` | 数值可按列排序。面积图用于趋势，散点用于两组数值的关系。地图用离线轮廓 |
| 编辑与选择 | `Input`、`NumberInput`、`Textarea`、`Checkbox`、`Switch`、`Select`、`Combobox`、`MultiSelect`、`RadioGroup`、`SegmentedControl`、`Slider`、`RangeSlider`、`Stepper`、`DatePicker` | 输入精确数字、调整上下限、搜索单选或组合筛选时选用相应的受控输入 |
| 操作与条件 | `Button`、`CopyButton`、`Link`、`Show` | 回调更新回答状态，复制与链接由用户主动触发 |

汇总读数使用 `Value`。例如 `<Value value={remainingDays} unit="天" tone="accent" />` 用主题强调色标出剩余天数，数值、精度与单位照常计算和展示。图表数据可绑定派生数组，例如 `values={[64, rate]}`，表格可绑定筛选与映射后的字符串矩阵。

## 组合优先

优先组合现有原语。只有可复用的行为、语义或平台能力无法通过现有组件表达时，才扩展目录。每种注册类型都要提供[默认和自定义预设](../fixtures/primitives.ts)，在相同数据下对照外观并验证交互。

1. [松饼食谱](../fixtures/recipe.json)用一个滑块驱动七个用量，验证一对多更新、精度和往返。
2. [温度换算](../fixtures/temperature.json)用相同的数值读取机制验证倍率和偏移量。
3. [出行预算](../fixtures/trip.json)将本地图片、徽标、人数步进器、折叠明细和总价组合起来。费用是演示数据。每人 80 元车费、38 元午餐和 50 元门票，总价与明细均随人数重新计算。
4. [实验评估](../fixtures/evaluation.md)把输入、分段选择、清单、图表、复制与重置组合成一个可操作的界面。
5. 需要增删和重排时，在容器中以数组生成[带稳定键的子树](dynamic-views.md)。少量预定义视图可用 `Show` 切换，隐藏会卸载子树并关闭临时浮层，回答级状态保留。

## 受控选择与区间

单选也可以提交和标签不同的值。用 `options={[{label:"短片（8 秒）",value:"8"},{label:"长片（12 秒）",value:"12"}]}`，状态初值写成 `"8"`。点击长片后事件值为 `"12"`，可以直接用 `Number` 转成数字。所有选项需采用同一种记录形状，值必须唯一。

- `RangeSlider` 的值是两个有序端点。`MultiSelect` 的值是唯一且属于当前选项的字符串数组，空数组表示全部取消。
- `Tabs` 的选项与直接子节点一一对应。只有活动面板包含可操作内容。需要动态生成行时，把列表放在面板内。面板切换不会重置回答状态。
- `Table` 启用 `sortable` 后，点击列头依次按升序、降序、原序显示。排序只作用于本地展示，原始行和其他视图不变。
- 新交互以 [Base UI](https://base-ui.com/react/overview/quick-start) 和本项目的主题令牌实现。键盘检查参考 WAI 的[组合框](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)、[双滑块](https://www.w3.org/WAI/ARIA/apg/patterns/slider-multithumb/)、[标签面板](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)和[模态对话框](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)模式。

## 标题和字段归属

`Card.title` 是可绑定的非空文本。普通卡片标题从二级开始，嵌套的有标题卡片逐级递进。省略时不占位置。需要自定义标题排列时，可省略 `title`，在卡片中组合 `Heading`、`Row` 和其他内容。

每个组件只接受自己声明的属性。比如 `Dialog.title` 必填，`Card.title` 可选，`Box` 没有 `title`。字段词典只解释重复的类型与规则。遇到错误时，严格入口仍按目录拒绝。流式容错仅在确认错放的字段在所有声明处都是同一取值域的可选纯外观字段、且值为合法字符串枚举或布尔字面量时，才会在容器上省略该字段并记录原文位置。未知名称、行为、资源、事件和动态表达式不适用此规则。

## 资源和交互边界

- 图片使用随应用打包的 `alpine`、`coast`。加载时保留比例，失败时显示替代文字。图标限[预置目录](component-reference.md#icon)中的 50 个名称，可根据状态切换。
- `GeoMap` 用经纬度在离线轮廓上标记地点，采用等距圆柱投影并在反经线裁切，适合展示位置分布。[Natural Earth 陆地轮廓](https://github.com/topojson/world-atlas)
- `Link` 使用静态 HTTPS 地址并显示目标主机，`CopyButton` 由用户点击触发并在失败时反馈。普通事件传递控件载荷，业务计算和状态更新交给运行时。
- 日期使用 `YYYY-MM-DD`。`Formula` 通过 KaTeX 排版，超过 2048 个 UTF-16 码元时保留原文。`CodeBlock` 和普通 Markdown 代码示例只作展示。[公式实现](../packages/components/src/Formula.tsx)

## 默认视觉规范

只传内容、数据和必要事件时，组件应可读、可操作，并适应明暗主题和窄屏。模型可选语义属性，具体样式由客户端实现。[主题令牌](../packages/design-system/src/styles.css) · [组件源码](../packages/components/src/)

| 维度 | 本项目的基准 | 设计参考 |
| --- | --- | --- |
| 字体与层级 | 正文继承系统无衬线字体，代码使用系统等宽字体。默认字号和行高为正文 16/24、小号正文 14/20、辅助文字 12/18、主标题 24/28。标题、控件、正文分别使用 600、500、400 的字重 | [字体与语义令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-semantic.css) |
| 颜色与焦点 | 浅色正文和次要文字用 `#0d0d0d`、`#5d5d5d`，深色用 `#fff`、`#afafaf`。表面和分隔线随主题切换。点击或触摸时不显示焦点外圈，Tab 导航时恢复，浮层沿用同一规则。普通文字的对比度目标至少为 4.5:1 | [基础色阶](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-primitive.css) · [无障碍指南](https://developers.openai.com/plugins/concepts/ui-guidelines#accessibility) |
| 布局与图标 | 基础间距 4px，常用 8、12、16、20、24px。标签靠左，表格数值列靠右。导航图标用与文字对齐的单色轮廓。品牌图标放在工具栏 | [布局与图标指南](https://developers.openai.com/plugins/concepts/ui-guidelines#visual-design-guidelines) |
| 控件 | 圆角、间距、悬停、按下、焦点和禁用状态沿用设计令牌。窄屏触控区域优先 44px，滑轨和手柄的视觉尺寸参考图 2 | [控件令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css) · [滑块样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Slider/Slider.module.css) |

下面的字号为默认根字号下的 CSS 像素，实现用 `rem` 随用户字号缩放。

| 场景 | 从高到低的字号 |
| --- | --- |
| 单项预览 | 组件介绍 32 → 卡片主标题 24 → 正文 16 |
| 出行预算 | 回答主标题 24 → 折叠标题 20 → 费用名称和金额 16 → 单位 12 |
| 嵌套折叠 | 外层标题 20 → 内层标题 18 → 正文 16 |
| 食谱 | 回答主标题 24 → 食材分组 18 → 食材名和用量 16 |
| 表格 | 表格标题 18 → 列标题 16 → 单元格 14 |
| 图表 | 图表标题 18 → 读数 16 → 标签和单位 12 |

每深入一层折叠面板，标题与正文的字号差减半，正文保留 16。独立 Markdown 的六级标题依次为 24、22、20、19、18、17，折叠区域内按所在层级与正文的字号差缩放。验收时展开相邻面板核对实际字号，折叠箭头只反映所在面板的状态。指标区优先集中说明读数含义，窄屏按内容重排，表格保留可读字号，图集和代码在组件内滚动。

## Select 的展开态

参考 [Select 的选项样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Select/Select.module.css)、[菜单令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css)和 [WAI-ARIA 单选组合框示例](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)。项目保留字符串选项和 `select` 事件，使用页面内弹层控制展开时的实际外观。

- 默认字号下，菜单圆角 12px、内距 6px，选项垂直内距 6px、水平内距 8px，文字 14px、行高 20px。勾选槽固定 16px，切换选项时文字左边缘不跳动。窄屏增大可点击区域。
- 对勾表示当前已提交的值，背景强调当前候选项。方向键移动候选项，Home 和 End 定位首尾。Enter、空格确认，Tab 确认并继续焦点导航。Escape 或点击外部取消。重复选中原值不增加事件次数。
- 浮层默认跟随触发器宽度。模型实验输入框中的菜单至少留出 14rem 显示完整选项，窄屏以视口可用宽度为限。展开方向随可用空间调整，长列表在菜单内滚动，键盘高亮项保持可见。禁用时不能打开菜单。

## 选型依据

[OpenAI 工程原文](https://openai.com/index/how-we-built-intelligent-ui/)以 `box` 和 `text` 说明低层组件的粒度，并展示了配方换算、勾选清单、图片和数据可视化等场景。文章没有给出完整的内部注册表或每个组件的字段。下表是本项目的设计清单，数量不能用来推断 ChatGPT 内部组件总数。

| 参考 | 对项目的影响 | 适用边界 |
| --- | --- | --- |
| [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 公开组件目录](https://github.com/openai/apps-sdk-ui/blob/main/AGENTS.md) | 采用统一的组件默认值，为选择、表单、图片、徽标和代码展示提供独立入口 | 这是面向 ChatGPT 应用开发者的设计资源。组件同名也不保证契约与内部实现相同 |
| [Disdjj 对 Intelligent UI 的分析](https://github.com/Disdjj/intelligent-ui-demo/blob/main/ANALYSIS.md) | 区分可复用的布局、内容、数据节点与依赖宿主服务的业务组件 | 社区观察受样本与客户端版本限制。本文不把其推测的数量或实现协议当作官方规范 |
| [Thesys 的 Open Intelligent UI](https://github.com/thesysdev/open-intelligent-ui) | 借鉴其按布局、输入、媒体和数据组织能力的思路。把表格与图表用于不同问题，让组合样本共享基础组件 | 这是独立的开源实现。项目沿用自己的 UI 树与校验流程 |

### 12 张界面参考的拆解

编号对应设计阶段本地保存的 `attachments/openai-iui-N.png`，原图未随仓库分发。观察限于画面中的视觉与交互线索，无法确认 ChatGPT 内部组件结构、字体文件或精确像素值。表中组件名称与属性属于本项目。

| 图 | 可观察的细节 | 可用组合 | 关键语义属性 |
| --- | --- | --- | --- |
| 1 | 彩色方形图标、状态点、细边指标、突出的数字 | `Row` + `Icon` + `Heading` + `Badge`，`Grid` 内放 `Card` + `Value` + `Progress` | `tile`、`dot`、`emphasis`、`prefix`、`unit`、`tone`、`showLabel` |
| 2 | 胶囊输入框、并排选择器、分段选项、滑杆右侧读数 | `Input` + `Grid` + `Select` + `SegmentedControl` + `Slider` | `size`、`step`、`prefix`、`unit`、`showBounds` |
| 3 | 圆形勾选、次级说明、淡绿反馈、分色进度条 | `Checkbox` + `Divider`，`Box` 内放 `Icon` 与 `Text`，多个 `Progress` 共用刻度 | `description`、`surface`、`tone`、`size` |
| 4 | 环心总计与旁置图例，零值仍有名称 | `DonutChart` 计算合计，外层用 `Show` 切换 | `labels`、`values`、`unit`、`size` |
| 5 | 分层节点、箭头分支并汇合 | `Diagram` 以节点和边描述流程 | `levels`、`edges`、`tone` |
| 6 | 浮层与触发器等宽，左侧对勾，选中项浅底 | `Select` 管理展开、键盘和选中状态 | `options`、`value`、`size` |
| 7 | 无外框表格、数字列右对齐、清单勾选后划线 | `Table` + `Row` + `Badge` + `Progress` + `Checkbox` | `columnAligns`、`emphasisColumn`、`density`、`strikeThrough` |
| 8 | 日历图标、月份导航、圆形选中态、复制操作 | `DatePicker` + `Textarea` + `Row` + `Button` + `CopyButton` | `min`、`max`、`size`、`label`、`variant`、`disabled` |
| 9 | 多行输入、浅灰提示、约 10px 圆角 | `Textarea` | `placeholder`、`rows`、`monospace` |
| 10 | 4:3 图片、标题和副标题构成横滑图集 | `Carousel` 包裹 `Box`，内部使用 `Image` + `Text` | `columns`、`gap`、`aspectRatio`、`fit`、`radius` |
| 11 | 对齐的双折线与网格，同一横坐标下比较读数 | `LineChart` 增加比较数据 | `seriesName`、`compareName`、`compareValues`、`unit`、`showGrid` |
| 12 | 代码、居中分式、实体名称 | `CodeBlock` 展示，`Textarea` 与 `CopyButton` 绑定同一状态，`Formula` 排版，`List` 内放 `Link` | `language`、`wrap`、`monospace`、`inline`、`href` |

## 如何复验

在组件库的「组合示例」选择「手冲实验筛选」。[七组杯测样本](../fixtures/brew-experiment.ts)中默认命中 6 组，平均 84.8 分。把水温上限调到 95°C、移除耶加雪菲、用时上限改为 2 分 30 秒、预算上限改为 4 元，结果依次为 5、3、1、0 组。重置后核对散点图和表格再次显示 6 组。这个示例用实际的 Worker 控制器运行，检查器可编辑程序快照。

在组件库切换默认和自定义样式，核对对应的 JSON。打开[实验评估](http://localhost:5173/#lab)，把任务数从 100 调到 110，预计成本应从 16.80 变为 18.48。选择日期、勾选准备项并切换分析视图，核对摘要和复制内容是否随输入更新。[固定源文](../fixtures/evaluation.md)

运行 `pnpm test fixtures/evaluation.test.ts` 核对源文和快照。用浏览器测试检查实际读数、主题与交互。[浏览器用例](../tests/e2e/visual-primitives.spec.ts)
