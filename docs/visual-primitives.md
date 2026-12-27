# 视觉规范与截图拆解

截图能说明视觉效果，无法证明 ChatGPT 内部组件名称、字体文件或精确像素值。设计依据包括 [OpenAI 对 Intelligent UI 的实现说明](https://openai.com/index/how-we-built-intelligent-ui/) 中关于默认值和自由组合的思路，以及 [Apps SDK 的视觉指南](https://developers.openai.com/apps-sdk/concepts/ui-guidelines/) 中关于系统字体、颜色、间距和图标的建议。

## 默认样式

只传入内容、数据和必要事件时，组件就应可读、可操作，并能适应明暗主题和窄屏。模型可通过语义属性表达差异。像素值、字体、图标和交互反馈由 Client 实现，详见[主题令牌](../packages/design-system/src/styles.css)与[组件源码](../packages/components/src/)。

| 维度 | 本项目采用的基准 | 设计参考 |
| --- | --- | --- |
| 字体与层级 | 继承系统无衬线字体，代码使用系统等宽字体。默认字号下正文 16/24、小号正文 14/20、辅助文字 12/18、主标题 24/28，分别表示字号和行高。标题用 600，控件用 500，正文用 400 | [字体与语义令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-semantic.css) |
| 颜色 | 浅色正文与次要文字用 `#0d0d0d`、`#5d5d5d`，深色用 `#fff`、`#afafaf`。表面与分隔线由主题决定，键盘导航使用系统蓝等可见焦点提示。点击或触摸时，Client 在文档根节点标记交互来源，统一关闭焦点外圈，覆盖同一文档的浮层。编辑文本不改变该标记，Tab 导航恢复键盘提示。普通文字与实际背景的对比度目标至少为 4.5:1 | [基础色阶](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-primitive.css)与[无障碍指南](https://developers.openai.com/plugins/concepts/ui-guidelines#accessibility) |
| 布局与图标 | 以 4px 为基础间距，常用 8、12、16、20、24px。名称靠左、成列数值靠右。导航图标使用单色轮廓、统一描边并与文字居中对齐。品牌图标留在工具栏，回答不重复放置品牌 | [布局与图标指南](https://developers.openai.com/plugins/concepts/ui-guidelines#visual-design-guidelines) |
| 控件 | 对齐公开组件的圆角、内容间距、悬停、按下、聚焦与禁用状态。桌面按控件类型设置高度，窄屏触控优先使用 44px。默认滑轨和手柄按图 2 的逻辑尺寸估算，实际数值见组件样式 | [控件令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-components.css)与[滑块样式](https://github.com/openai/apps-sdk-ui/blob/main/src/components/Slider/Slider.module.css) |

标题按内容层级选用字号。以下是本项目对公开字体令牌的映射，数字为默认根字号下的 CSS 像素。实现使用 `rem`，随用户的字号设置缩放。

| 场景 | 从高到低的字号 |
| --- | --- |
| 单项预览 | 组件介绍 32 → 卡片主标题 24 → 正文 16 |
| 出行预算 | 回答主标题 24 → 折叠标题 20 → 费用名称和金额 16 → 单位 12 |
| 嵌套折叠 | 外层标题 20 → 内层标题 18 → 正文 16 |
| 食谱 | 回答主标题 24 → 食材分组 18 → 食材名和用量 16 |
| 表格 | 表格标题 18 → 列标题 16 → 单元格 14 |
| 图表 | 图表标题 18 → 读数 16 → 标签和单位 12 |

折叠面板里每深入一层，标题与正文的字号差减半，正文仍为 16。独立 Markdown 的六级标题依次为 24、22、20、19、18、17。在折叠内容里，以当前子标题和正文的字号差为基准，按相同比例区分各级标题。该缩放规则由本项目定义。深层嵌套时差距会变小，实际阅读还需要结合分组间距和缩进。

验收时展开面板，读取相邻层级的实际字号，逐级比较。标题只加粗但与正文同大也算失败。表单标签沿用控件排版。折叠箭头只反映所在面板的状态。

指标页优先在页首说明一次含义，分栏内放读数和必要图标。桌面可以并列，窄屏按内容重排。代码和图集在自身范围内滚动，表格保留可读字号。字段与样式选项见[组件参考](component-reference.md)。

## 12 张界面参考的拆解

以下编号对应设计阶段本地保存的 `attachments/openai-iui-N.png`。原图不随仓库分发。对话气泡、滚动和分享菜单属于宿主，表中只列回答内部的组合方式。

| 图 | 可观察的细节 | 模型可以怎样组合 | 允许自定义的关键差异 |
| --- | --- | --- | --- |
| 1 | 彩色方形图标、状态点、细边指标、突出的大数字 | Row + Icon + Heading + Badge，Grid 内用 Card + Value + Progress | tile、dot、emphasis、prefix、unit、tone、showLabel |
| 2 | 胶囊输入框、并排选择器、分段选项、滑杆右侧读数 | Input + Grid + Select + SegmentedControl + Slider | size、step、prefix、unit、showBounds |
| 3 | 圆形勾选、次级说明、淡绿反馈、分色进度条 | Checkbox + Divider，Box 内放 Icon 和 Text，多个 Progress 共用刻度 | description、surface、tone、size |
| 4 | 环心总计和旁置图例，零值保留名称 | DonutChart 按数据算合计，外层用 Show 切换 | labels、values、unit、size |
| 5 | 节点分层，箭头分支再汇合 | Diagram 用节点名和边描述架构或流程 | levels、edges、tone |
| 6 | 浮层和触发器等宽、左侧对勾、选中项浅底 | 同一个 Select 管理展开、键盘和选中状态 | options、value、size，浮层视觉统一 |
| 7 | 表格无外框，数字列右对齐，清单勾选后划线 | Table + Row + Badge + Progress + Checkbox | columnAligns、emphasisColumn、density、strikeThrough |
| 8 | 带日历图标的日期框，月份导航，圆形选中态，复制操作 | DatePicker + Textarea + Row + Button + CopyButton | min、max、size、label、variant、disabled |
| 9 | 多行输入、浅灰提示、约 10px 圆角，普通模式隐藏拖拽角标 | Textarea | placeholder、rows、monospace |
| 10 | 4:3 图片、标题与副标题构成可横滑图集 | Carousel 包裹任意 Box，内部可用 Image + Text | columns、gap、aspectRatio、fit、radius |
| 11 | 两条折线、对齐的网格、同一横坐标下比较读数 | LineChart 可增加一组比较数据 | seriesName、compareName、compareValues、unit、showGrid |
| 12 | 代码、居中分式、实体名称 | CodeBlock 展示，Textarea 与 CopyButton 绑定同一状态供编辑复制，Formula 排版，List 内放 Link | language、wrap、monospace、inline、href |

## 数据、条件与操作

结构化展示已由容器、List 和 Table 覆盖。表格对齐按数据列指定，标题和表格不需要重复卡片外框。图表之外增加 GeoMap，以离线 [Natural Earth 陆地轮廓](https://github.com/topojson/world-atlas) 和经纬度表达位置，使用等距圆柱投影并在反经线裁切，不加载在线瓦片。它适合地点分布示意，不提供地理搜索或导航。

少量预定义内容可以通过 `Show` 切换。隐藏时子树卸载，临时弹层关闭，回答级状态保留。需要增删项目时，使用数组或对象状态和[动态视图](dynamic-views.md)。图表的 `values={[64, rate]}` 可以含派生值，表格的 `rows` 可以来自筛选和映射后的字符串矩阵。

日期采用 `YYYY-MM-DD`。链接显示目标主机，复制失败时提供反馈。公式由 [KaTeX](../packages/components/src/Formula.tsx) 排版，超过 2048 个 UTF-16 码元时保留原文。代码示例只作展示。

## 如何复验

在组件库切换默认和自定义并查看对应 JSON。打开“组合示例”下的“实验评估”，也可以进入 [本地实验评估](http://localhost:5173/#lab)。把任务从 100 调到 110，预计成本从 16.80 变为 18.48。选择日期、勾选准备项、切换三种分析视图，底部摘要与可复制文字都应反映最新状态。实验数据来自固定样本。

运行 `pnpm test fixtures/evaluation.test.ts` 核对[示例源文](../fixtures/evaluation.md)和固定快照。使用[浏览器用例](../tests/e2e/visual-primitives.spec.ts)核对读数、主题与交互。只有确认样本或编译产物的变化符合设计后，才重新生成快照并审阅差异。
