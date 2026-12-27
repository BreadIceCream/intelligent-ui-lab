# 从 12 张截图拆解基础组件

这里记录开源实现的组件契约。截图能说明视觉效果，无法证明 ChatGPT 内部组件名称、字体文件或精确像素值。设计依据包括 [OpenAI 对 Intelligent UI 的实现说明](https://openai.com/index/how-we-built-intelligent-ui/) 中关于默认值和自由组合的思路，以及 [Apps SDK 的视觉指南](https://developers.openai.com/apps-sdk/concepts/ui-guidelines/) 中关于系统字体、颜色、间距和图标的建议。

## 默认要做到哪一步

只给内容、数据和必要的事件，就应该能读、能操作、能适应窄屏和明暗主题。属性只用来表达信息差别。下列颜色为项目浅色主题的参考，深色主题用同一组令牌切换。

- 表面白色，正文近黑 `#0d0d0d`，说明灰 `#5d5d5d`，细线用低透明度正文色。蓝色 `#0169cc` 用于键盘焦点和强调，绿色与琥珀色表达成功和预警。数据系列允许独立配色并提供文字读数。
- 正文用系统无衬线字体，以 16px 根字号为基准。层级依次为一级标题、章节标题、小标题、正文、说明。代码沿用等宽字体，数学符号使用排版器字形。不要靠缩小文字塞下表格。
- 以 4px 为步长组织 8、16、24px 间距。图标和文字成行时垂直居中，金额和单位保持易读。高密度数字用对齐列，状态色同时配文字。鼠标或触屏点击后不出现焦点外圈，继续输入文字也不触发外圈。Tab 导航提供可见焦点。滑块的键盘焦点通过加粗和下划线强调当前读数。卡片默认薄边，选择器和日历浮在内容上方。
- 在“网格里每块重复绘制大图标和标题”与“页首一次说明，分栏内只放读数和必要图标”两种布局中采用后者。桌面两列指标，窄屏重排。图表和表单占满一行，长代码和图集只在自身范围内滚动。

## 逐张归类

编号对应本地 `attachments/openai-iui-N.png`。图中的对话气泡、滚动到末尾和分享菜单属于宿主界面。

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

## 能力表补出的部分

结构化展示已由容器、List 和 Table 覆盖。表格对齐按数据列指定，标题和表格不需要重复卡片外框。图表之外增加 GeoMap，以离线 [Natural Earth 陆地轮廓](https://github.com/topojson/world-atlas) 和经纬度表达位置，使用等距圆柱投影并在反经线裁切，不加载在线瓦片。它适合地点分布示意，不提供地理搜索或导航。

动态计算继续使用 `js live`、状态与派生绑定。筛选少量预定义内容时，用 Show 的布尔条件控制每一项，或者用一个分段选择器切换多个 Show。隐藏内容会卸载，回答级状态保留，子组件自己的临时弹层会关闭。状态保持标量。标为集合的属性支持字面量和计算结果，例如图表的 `values={[64, rate]}`，以及表格按门槛筛选和映射出的字符串行。具体类型见[组件参考](component-reference.md)。日期用完整的 YYYY-MM-DD 避免短年份歧义。Link 展示主机名，地址为静态 HTTPS。复制只在用户操作时写文本，失败有提示。公式通过 [KaTeX 受限配置](https://katex.org/docs/security) 排版，超过 2048 个 UTF-16 码元的输入直接保留原文。代码只编辑和展示，不运行 Python。没有引入多轮会话。

## 如何复验

在组件库切换默认和自定义并查看对应 JSON。打开“组合示例”下的“实验评估”，也可以进入 [本地实验评估](http://localhost:5173/#lab)。把任务从 100 调到 110，预计成本从 16.8 变为 18.48。选择日期、勾选准备项、切换三种分析视图，底部摘要与可复制文字都应反映最新状态。实验数据是固定教学样本。

[示例源文](../fixtures/evaluation.md) 通过项目编译器生成离线快照，运行 `pnpm test fixtures/evaluation.test.ts -u` 可更新。浏览器加载快照，计算沿用 Worker 中的 QuickJS。详细字段见 [自动生成的组件参考](component-reference.md)。
