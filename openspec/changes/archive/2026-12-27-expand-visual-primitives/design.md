# Design

## Context

现有 30 种节点由 Shared 描述，Server 生成目录并编译，Client 以注册表渲染。图 1–12 为用户提供的视觉样例，不足以推断 OpenAI 内部 API 或绝对像素值。采用 [Intelligent UI 原文](https://openai.com/index/how-we-built-intelligent-ui/) 的细粒度组合原则，借鉴 [Apps SDK 视觉指南](https://developers.openai.com/apps-sdk/concepts/ui-guidelines/) 的系统字体、间距、图标和明暗主题建议。

## Goals / Non-Goals

默认只填内容和行为就能阅读和操作。可调层级、信息密度、状态、数据编码与布局。固定交互反馈、焦点、裁切保护和安全约束。禁止任意 CSS、脚本、外部图块、外部图片和多轮对话。截图中的跳转到最新回答、导出菜单及 Python 执行属于宿主能力，不模拟空按钮。

## Decisions

### 组合与默认值

图 1 的图标与指标使用 Row、Card、Grid、Value、Badge、Progress。图 2/3/6/7/8/9 的配置、预算与清单复用单选、复选、滑块和文本控件，图 7 与能力表共享细分隔和列对齐。图 3–5 的页签由 SegmentedControl 与 Show 组合，图 10 横向内容使用 Carousel 包裹现有图文，图 11 扩展 LineChart，图 12 的可编辑代码由等宽 Textarea 与 CopyButton 组合，排版由 Formula、List 与 Link 提供。将图 4、5 和能力总结中的地理点建模为数据图形，避免模型直接提交 SVG。保留通用静态数组与标量绑定，避免另造语言。

滑块使用原生 range 输入，键盘焦点提示移到读数。其他控件统一按交互来源应用主题焦点令牌。点击和触摸不绘制外圈，输入文字保持该状态，Tab 导航恢复可见焦点。此规则覆盖 portal 弹层和实验室工具栏，保留选中标记。图 9 普通备注框的圆角按 1.5 倍显示比例估算为 0.625rem，保留行数语义和内容滚动。

### Shared 契约

DatePicker {label,value,onChange,disabled=false,min?,max?,size?} ISO YYYY-MM-DD，字符串 input 事件。CopyButton {text,label?,size?,variant?,disabled?} 复用 Button variant。Link {label,href,size?,variant?:'plain'|'outline'} 静态 HTTPS，无凭据且显示 hostname。Show {when:boolean}、Carousel {label,columns?:1|2|3|4,gap?} 两者容器，Carousel 默认 3。Formula {expression,inline?:boolean,size?}。
DonutChart {label,labels:string[],values:number[],unit?,size?} 非负可全零。Diagram {label,levels:string[][],edges:string[][],tone?} levels 分层唯一节点名，每条边 [来源名,目标名] 由上向下。GeoMap {label,labels:string[],latitudes:number[],longitudes:number[],tone?}。LineChart 新增 seriesName?,compareName?+compareValues?:number[] 成对出现、等长。全部 tone 沿用原 neutral/accent，以下单独扩展。
Progress 增加 showLabel?:boolean（false 仅保留可访问名称）、tone 扩展 success/warning/violet。Value 增加 prefix?:string、tone?:'neutral'|'success'|'warning'、emphasis?:boolean。Slider 增加 prefix?,unit?,showBounds?:boolean。Checkbox 增加 description?,strikeThrough?:boolean。Badge 增加 dot?:boolean 和 tone 'info'。Icon 增加 tile?:boolean。iconNames 追加 flask,target,wallet,settings,info,chart,shield,copy,reset,play,code,external。Box/Card surface 增加 success/warning。Table 增加 columnAligns?:string[]（start/center/end，等列数）和 emphasisColumn?:number（从 0 起）。Textarea 增加 monospace?:boolean。新属性未注明类型的文字均为 string。

### 实现和数据流

Server 从同一字段定义生成模型说明。日期选择由 Client 日历校验后发出 input，沿用 string 绑定，QuickJS 隔离计算摘要和可见性，应用前 Shared 复核整个树。错误保留最后有效树。日期以日历日传递，避免 UTC 转换偏移。Show 使用原有状态和稳定节点。复制只写文本并给反馈，链接只能由用户主动打开，禁止任意宿主调用。公式优先采用受限数学排版库，禁用可信扩展并限制输入和展开。地图采用随包的离线轮廓和等距圆柱投影，提供可读地点清单。

### 原文对照

现有 Server 只把编译快照交给 Client，快照会省略源码结构和未编译片段。真实模式由 Server 对每个已接收的非空 output_text 增量先发布 `model.delta`（字符串 `delta`），再走原有的编译路径。沿用回答 ID 与源文 64 KiB 总量上限，越界终止并保留此前内容。Shared 严格校验消息字段。Client 仅为当前真实请求累计只读文本，不进日志、存储或 QuickJS。单个预览保持挂载，原文按桌面并排、窄屏上下排列。编译失败时两侧可能处于不同进度，保留诊断。通过本地 SDK 替身和浏览器请求拦截验证真实模式路径。

### 真实模式提示词

仅在模型实验的真实模式使用一份前端常量作为占位与填入内容。结合图 1–9 提供初始计算条件，与离线组合和服务端模型指令相互独立。空草稿、非生成中、无修饰键且不在输入法组词时响应 Tab，点击填入与键盘复用同一逻辑。保留手动编辑和显式提交。原始问题上限以及服务端协议不变。

## Risks / Trade-offs

静态数组限制任意动态序列，动态指标沿用标量绑定。图形支持小规模教学数据，长内容局部滚动或换行。日期弹层需检查裁切、焦点恢复和窄屏。地图定位精度只用于示意。每类提供两种预览并在实际浏览器验证。

## Migration Plan

同一版本发布协议、客户端、模型目录与示例，原树字段与事件保持兼容。旧客户端无法识别真实模式的新消息，回滚时先停用新消息、新示例和模型目录，再还原渲染器和契约。
