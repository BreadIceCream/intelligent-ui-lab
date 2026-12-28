# Intelligence UI Lab 架构设计

**Client 持有回答状态，实现组件和默认视觉样式。** Server 将模型输出编译为程序快照，Shared 定义两端共用的组件与数据契约。用户操作已显示的控件时，客户端用最新状态重新求值和渲染。

## 1. 总体架构

```mermaid
flowchart TB
    Contract["Shared · 组件、程序、事件与消息契约"]
    subgraph Server
        Request["POST /api/answer"] --> Prompt["问题、组件目录与输出协议"]
        Prompt --> Provider["Responses SDK · 模拟或真实传输"]
        Provider --> Parser["分块与 Babel 解析"]
        Replay["POST /api/replay · 固定源文"] --> Parser
        Parser --> Compiler["校验、依赖隔离与编译"]
        Compiler --> Stream["SSE · 完整程序快照、原文与诊断"]
    end
    subgraph Client
        Receive["读取消息并核对版本"] --> Controller["每条回答的控制器"]
        Controller <-->|状态副本与求值结果| Worker["Worker · QuickJS WASM"]
        Controller -->|已验证的结果树| Renderer["React 与组件库"]
        Renderer -->|用户事件| Controller
    end
    Stream --> Receive
    Contract -.-> Prompt
    Contract -.-> Compiler
    Contract -.-> Controller
    Contract -.-> Renderer
```

实线表示数据流，虚线表示依赖。固定源文回放绕过模型调用。程序回放直接加载快照，也绕过服务端编译。组件库可以单独加载一棵节点树，用于验证默认值、样式和事件。

开发和预览通过 [Vite 插件](../apps/client/vite.config.ts) 挂载同源 [Node 中间件](../apps/server/src/middleware.ts)。客户端构建产物本身不包含 HTTP 服务。项目以 Web 单条回答为边界，尚未提供多轮会话或通用远程资源服务。

## 2. 职责与依赖

### 开发原则：复用成熟工具，聚焦 Intelligent UI

**标准 JavaScript 的运行语义由隔离引擎负责。** 新增能力、修复错误和优化性能时，先核实现有工具能完成的工作。自研代码集中解决回答协议、流式恢复、组件映射、交互状态和权限管理等项目特有的问题。

| 层次 | 职责 | 审查边界 |
| --- | --- | --- |
| Babel | 解析 JavaScript 和 JSX，分析词法绑定，生成代码 | 复用语法树和作用域信息，避免再写通用表达式解析器 |
| 自定义编译器 | 组装回答程序，将注册组件、状态声明和事件转换为受约束的 UI 接口，检查引用依赖与权限 | 不逐个翻译标准方法，不用方法白名单定义语言子集 |
| QuickJS | 在隔离上下文中执行函数、闭包、控制流、属性查找、类型转换和集合运算 | 由引擎决定求值结果及运行异常，禁止回退到宿主执行 |
| Client Runtime 与 React | 校验输出和写入，按稳定键协调组件，提交或回滚交互 | 模型代码与函数留在隔离环境，渲染器只接收已验证的数据和事件标识 |

例如采购单用 `items.filter(…).map(…)` 生成商品行。[动态 JSX 编译器](../packages/compiler/src/dynamic-view.ts) 将行内 JSX 转成组件工厂调用，登记可绑定属性和事件写入范围。[QuickJS](../packages/runtime/src/quickjs.ts) 决定哪些记录通过筛选、回调如何执行。改用引擎已支持的其他集合方法时，只要仍符合权限和数据契约，就无需为该方法单独添加编译分支。

**遇到“不支持”的写法时，先定位拒绝发生在哪一层。**

1. 用最小示例核对 Babel 能否解析，以及相同运行配置下的 QuickJS 能否执行其中的普通计算。工具确实缺少能力时，优先评估配置、升级或成熟的转换插件。
2. 若工具支持且符合 UI 契约，却被项目拦截，修正造成误拒的通用规则。若涉及宿主访问、动态执行、状态写入或资源预算，保留必要限制，并在设计中说明拒绝依据。[全局能力清单](../packages/protocol/src/native-globals.ts) 限制可访问的入口，不枚举每个对象可调用的标准方法。
3. 验收时加入原始失败用例、另一种等价写法和越权反例。重构或优化还要用相同输入比较计算结果、可见界面、事件目标、状态与失败回滚，确认行为一致后再比较性能。

#### 执行模型的取舍

项目采用原生计算和声明式快照。Babel 保留语法树与词法绑定，QuickJS 按照 JavaScript 语义执行同步计算。逐方法翻译会让项目维护一套与引擎可能分离的调用规则，曾使 `filter(Boolean)`、局部解构等合法写法遭到误拒。把整个界面和闭包留在常驻虚拟机则需要独立处理流式程序替换、状态迁移与失败回滚。[早期评测](model-evaluation.md#早期编译与恢复实验)

隔离上下文按次创建。客户端持有回答状态和最后一次有效程序。动态子项由组件工厂生成，事件按稳定路径在新的上下文中重建回调。这样可以在后续快照到达或候选失败时保留输入，并按原始程序回放。项目从 OpenAI 的工程文章借鉴服务端编译、客户端执行和平台渲染的职责划分，QuickJS 与快照格式是本项目的实现选择。[OpenAI Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)

### 2.1 Server 负责生成、校验和编译

| 模块 | 职责 |
| --- | --- |
| [提示词构造](../apps/server/src/model/prompt.ts) | 从共享契约提取组件、属性、默认值和事件，结合所选协议提供说明与示例 |
| [模型适配](../apps/server/src/model/provider.ts) | 每次提交使用当前问题，调用 Responses SDK，读取工具输入或文本增量。离线模拟使用本地传输 |
| [流式解析](../packages/parser/src/index.ts) | 解析内容块并保留原始位置。混排文本可预览未闭合容器，显式内容块在闭合后发布 |
| [编译器](../packages/compiler/src/index.ts) | 校验组件与权限，隔离局部错误，生成含稳定节点、绑定、状态初值和计算逻辑的快照 |
| [回答协调](../apps/server/src/model/answer.ts) | 控制超时与取消，协调局部修复，按递增版本分发快照、诊断和终态 |

[输出协议](../apps/server/src/model/formats.ts)决定如何分块。C 使用自定义工具的输入增量，B 使用严格 JSON 文本增量，A 使用 Markdown、`js live` 围栏和独立 JSX。三者共享编译器与权限策略。Server 可以检查 `value={c}` 的引用，用户选定的 `c` 值由 Client 持有。拖动滑块不要求服务端重新编译。

### 2.2 Shared 维护两端共同理解的契约

| 契约 | 约定内容 | 使用方 |
| --- | --- | --- |
| 组件 | 名称、用途、属性类型、必填项、行为默认值、允许的语义样式及事件签名 | 提示词构造、编译校验、客户端校验与组件绑定 |
| 程序与 UI 树 | 状态初值、同步计算函数体、输出名、节点标识、属性映射与事件绑定，以及求值后的节点结构 | Compiler、Runtime、Renderer |
| 本地事件 | 事件标识、载荷类型与作用域 | 组件、事件分发器、Runtime |
| 传输消息 | 回答 ID、协议版本、程序版本、修复记录和消息类型 | Server 分发器、Client 接收器 |

[组件元数据](../packages/protocol/src/component-metadata.ts) 将组件用途、容器能力、字段、默认行为、动态绑定和事件提供给两端。Server 依此编排模型指令和编译控件，Client 注册表按类型映射 React 实现。默认与自定义预设均参加目录一致性检查。[组件参考](component-reference.md) 由目录生成。跨字段规则（例如滑块步长是否合法）仍由专用校验逻辑处理。

新增属性优先沿用 React 和主流组件库中含义相符的名称与取值。例如输入控件沿用 [React 的 `value` 和 `onChange`](https://react.dev/reference/react-dom/components/textarea)，本项目的回调直接接收新值。含义相同的枚举优先引用共享定义，例如 `Button` 和 `CopyButton` 共用按钮变体。含义不同的同名属性保留各自的取值，例如 `Text.weight` 表示字重，`Divider.weight` 表示线宽。[MUI Button](https://mui.com/material-ui/api/button/) 与 [Divider](https://mui.com/material-ui/api/divider/) 的 `variant` 也各有适用范围。扩展枚举时同时验证模型指令、静态与动态绑定、客户端主题和异常值恢复。

系统指令从 Shared 的同一份字段定义生成。公共说明按取值和行为复用，`tone`、`variant`、`weight` 等容易混淆的枚举按组件各自表述。模型仍可在单次响应中使用整个目录，输出协议和 JSX 语法不变。[目录一致性测试](../packages/protocol/src/component-field-consistency.test.ts)检查例外理由与字段漂移，[指令示例测试](../fixtures/prompt-execution.test.ts)把模型收到的示例编译后交给 QuickJS 操作，检查实际读数和列表身份。

Shared 只放跨端定义、可序列化数据结构及平台无关的校验逻辑。Server 和 Client 均可依赖 Shared，Shared 不反向引入任何一端。组件契约描述可用能力，Client 的组件注册表将名称映射到真实视图。

### 2.3 Client 负责执行、状态和呈现

| 模块 | 职责 |
| --- | --- |
| ModelPage、ModelSource | 单轮聊天展示实际提交的问题和流式回答。真实模式按需打开右侧栏对照原文、有效源码和修复记录 |
| Stream Receiver | 校验回答归属、协议版本和消息结构，过滤过期或重复的程序快照 |
| Runtime、Sandbox | TypeScript 控制器经 ExecutionEngine 接口将计算交给专用 Worker 内的 QuickJS WASM，验证结果后发布 UI 树 |
| State Store、Event Dispatcher | 按回答隔离状态与事件。将组件事件转换成类型明确的载荷，更新状态后重新求值 |
| Renderer、Reconciler | 把节点映射为已注册的组件，保持稳定的类型、父级位置和 key。复用 React 的协调能力，避免无关控件重新挂载 |
| Component Library | 实现具体视图、键盘与手势交互、可访问名称、焦点和禁用状态 |
| Design System | 统一处理颜色、间距、字体、主题、响应式布局和动效 |

## 3. 组件与默认样式

数值展示统一由 Client 处理。非整数默认四舍五入保留两位，整数默认不补零。`Value` 的 `precision` 可固定显示 0 至 6 位小数，例如 16.8 显示为 16.80，1.005 显示为 1.01。`tone="accent"` 使用主题强调色，数值、精度和单位沿用同一规则。进度、控件和图表按原始数值计算。文本、表格字符串及复制内容保持原样。

以下为 A 组混排输入。滑块的默认范围、语义属性和实际外观分别由不同模块处理。

````markdown
```js live
const [c, setC] = useState(20);
```
<Box padding="md" gap="sm">
  <Slider label="摄氏温度" value={c} onChange={setC} />
</Box>
````

| 设计问题 | 由谁决定 | 本例 |
| --- | --- | --- |
| 显示哪些内容，如何排列 | LLM 在契约范围内选择 | 将标签与滑块放进同一容器 |
| 滑块未指定范围时如何工作 | Shared 在节点校验时填入缺省值，Client 据此显示 | `min` 缺省为 0，`max` 缺省为 100，显式传值优先 |
| 如何校验值和事件 | Server 检查静态声明，Client 检查求值结果和事件载荷 | `value` 为数字，`onChange` 接收数字，具体回调留在 Runtime 内 |
| 允许哪些样式意图 | Shared 声明受支持的属性与枚举 | `padding="md"`、`gap="sm"`、`color="secondary"` |
| 显示多少像素、使用何种颜色 | Client 的设计系统和组件实现 | 将间距映射为设计令牌，按当前主题选择前景色与滑轨颜色 |

组件在零样式参数下也要可读、可操作。每种组件都有[可选语义属性](../fixtures/README.md#自定义属性)，模型不能传入任意 CSS、原始 HTML 或宿主回调。调整滑轨的默认颜色只改 Client。若新增属性或修改行为默认值，则评估旧程序的兼容性，同步共享契约、两端校验、提示词说明和回放用例。

### 组件默认视觉规范

实现以[设计令牌](../packages/design-system/src/styles.css)和[组件实现](../packages/components/src/)为准。尺寸、主题取值和截图依据见[组件选型的默认视觉规范](component-inventory.md#默认视觉规范)。

- 视觉层级从主标题、分组标题到正文逐级递减。默认主题与自定义预设均需验证浅色、深色、窄屏和放大文字。
- 鼠标、触屏和键盘分别验证。点击不留焦点外圈，Tab 导航需要可见提示，焦点规则也适用于弹层。
- `Image` 只使用登记的本地资源。`GeoMap` 使用离线轮廓。`Link` 只接受静态 HTTPS 地址，`CopyButton` 由用户主动触发。脚本无法据此获得宿主网络和剪贴板权限。

## 4. 从源文本到用户操作

[固定温度源文](../fixtures/source.ts)按阶段送入编译器。A 组的 `js live` 围栏闭合后才参与计算，普通示例保持原文。B、C 组以完整内容块为解析边界，同一 JSX 块允许多个并列根。图中的 V1 至 V4 是[验收场景](acceptance-criteria.md#2-核心端到端用例温度转换器)的逻辑阶段，实际发布次数取决于源文和切分方式。

```mermaid
sequenceDiagram
    actor U as 用户
    participant C as Client
    participant S as Server
    participant M as 固定源文
    U->>C: 请求温度转换器
    C->>S: 开始流式回放
    S->>M: 读取温度场景
    M-->>S: 标题与部分状态声明
    S-->>C: V1 展示标题
    M-->>S: 完整状态声明和滑块
    S-->>C: V2 滑块绑定状态 s1
    C->>C: 首次初始化为 20°C
    U->>C: 拖动到 30°C
    C->>C: 本地事件更新 s1
    C->>S: 继续回放
    M-->>S: 换算逻辑与容器起始标签
    S-->>C: V3 补充计算和容器
    M-->>S: 结果文本与结束标签
    S-->>C: V4 补充结果节点
    C->>C: 复用 s1 和滑块节点，计算 86°F
    C-->>U: 首次显示结果 86°F
```

### 程序与结果树

[程序快照](../packages/protocol/src/types.ts)中的 `root` 是静态模板，`states` 声明初值，`source` 和 `outputs` 提供计算逻辑与输出名。`targets` 把状态或输出映射到节点属性，`bindings` 描述控件事件。`views` 为动态子表达式提供模板、插入位置和隔离程序。页面只呈现通过求值和整树校验的结果。

[控制器](../packages/runtime/src/controller.ts)为每条回答保留独立状态。收到新版本后，相同名称和顶层类型的状态沿用用户值。试算期间发生输入时，控制器按更新后的状态重试。版本号决定先后顺序，组件身份由节点标识决定。把版本号用作 React key 会导致控件重新挂载。

### 本地事件

以采购单上移一行为例，客户端核对版本、节点、事件、禁用状态和载荷，按模板与业务键定位当前行。QuickJS 重新建立回调并返回授权写入。控制器用候选状态重算整树，验证通过后一次提交状态、绑定和界面。删除后旧事件失效。[动态视图](dynamic-views.md)给出了可运行示例、预算与重排规则。

`RangeSlider` 传两个有限数构成的有序数组，`MultiSelect` 传无重复的字符串数组。只有匹配的控件才可直接绑定相应数组状态。单选使用字符串，选项可将显示用 `label` 和计算用 `value` 分开。[事件入口](../packages/runtime/src/control-events.ts)先读取纯数据，再核对绑定、当前选项、边界和活动面板。[回放](../apps/client/src/experiment/replay.ts)复用同一载荷读取器，并单独核对时序和绑定。React 管理焦点、搜索词、浮层开关和表格展示顺序，这些临时界面状态不属于回答程序。

## 5. 版本、安全与恢复

### 传输边界

| 接口 | 用途 |
| --- | --- |
| `POST /api/answer` | 模型实验。显式指定协议与模拟或真实模式，返回 SSE |
| `POST /api/replay` | 选择固定场景和切分方式，返回 SSE |
| `POST /api/resume` | 按回答 ID 恢复已暂停的固定流，原连接继续发送 |

[消息契约](../packages/protocol/src/stream.ts)用 `answerId` 区分回答，`schemaVersion` 标识格式，`program.snapshot` 中的 `version` 标识程序版本。请求字段、状态码和示例见[服务端接口](../apps/server/README.md)。

| 消息 | 接收端处理 |
| --- | --- |
| `answer.start` | 初始化回答上下文 |
| `model.delta` | 真实模式下按顺序保留原始增量，包括空白、转义和未完成片段 |
| `markdown.delta` | B、C 在正文块闭合前展示可读片段，只在当前模型回答生效，按块内 UTF-16 偏移接续 |
| `program.snapshot` | 忽略过期版本，试算成功才发布新树 |
| `answer.paused` | 固定流等待继续，本地交互仍有效 |
| `repair.records`、`repair.status` | 按版本关联修复位置，独立展示修复进度 |
| `diagnostic` | 展示错误阶段、位置与公开原因，可恢复错误允许后续内容继续 |
| `answer.complete`、`answer.error` | 终止生成，保留最后有效结果。部分完成时错误携带 `partial: true`，主生成回执可附带 `usage.inputTokens` 和 `usage.outputTokens` |

服务端按请求协商 SSE 压缩。支持 gzip 的连接保留完整事件，首条原文、程序快照、修复、诊断和终态立即刷新，其余相邻文本在 8 ms 或约 8 KiB 内合批写入。逐字节回放不压缩。这样保留原始增量和完整快照，减少同一回答内的重复字节，客户端不必维护差分基线。

Shared 按新增文本累计 UTF-8 字节数，在两段之间切开代理对时校正累计值。Client 保留所有原始帧，以动画帧合并文字显示，在程序、诊断、取消和终态处理前同步原文；后台或无绘制事件时提供定时刷新。检查器隐藏时无需读取滚动布局。

### 边生成边阅读

[块解码器](../packages/parser/src/blocks.ts)只公开已确定属于 Markdown 的连续字符。可能构成 CFG 结束标记的尾部、未读完的 JSON 转义和待配对的 Unicode 码元继续等待。遇到短片段后上游暂停，Server 在合批窗口结束时主动推进，不依赖下一次网络到达。JS 和 JSX 仍在完整校验后进入程序，A 组沿用混排语法边界。

[临时正文](../apps/client/src/model/StreamPreview.tsx)复用受限的 Markdown 渲染，与程序渲染分离。普通快照接替或回答终止时清除尾段，在途的局部修复可继续更新先前组件。显示帧不会触发引擎计算、增加程序版本或进入本地回放。用户上滚查看旧内容、选中文字或操作控件时，页面停止跟随，点击下箭头可回到最新内容。减少动态效果时直接展示。

### 实验记录

模型页为每次回答新建[内存记录](../apps/client/src/experiment/journal.ts)。流接收器登记合法消息，程序试算后附带结果，交互观察器在控制器写队列内登记完成或拒绝时的状态。观察失败不参与事务。生成结束后仍保留本轮本地输入。检查器从同一记录读取摘要、修复批次和可筛选的明细。详情与用量不写入模型指令。

[离线导入](../apps/client/src/experiment/replay.ts)逐条重验消息、程序与操作，使用新 Worker 和控制器执行已记录的程序与控件事件。不能将记录中的状态作为宿主指令，不能替代当前回答。摘要只投影安全字段，完整文件的范围和上限见[模型评测](model-evaluation.md#页面检查器与本地回放)。

### 数据计算边界

视图绑定与 JavaScript 顺序分别处理。显式 JSX 块支持多个根节点，按原文预留身份。流式接收时，依赖后置声明的组件或动态子表达式暂缓发布；到达新声明后重新绑定，使用当前交互值。正常的 JavaScript 词法作用域、暂时性死区和调用顺序仍交给引擎。预置图标可以随表达式变化，实际名称必须经过注册目录校验，不能动态接入任意资源。

Server 通过 [Babel 的作用域分析](../packages/compiler/src/native-policy.ts) 核对自由变量、状态声明、事件写入权限与语法预算。普通 JavaScript 保留原有结构，由生成器序列化。编译器只为 useState、输入事件和导出值接入专用接口。[共享能力入口](../packages/protocol/src/native-globals.ts) 供服务端与客体使用。标准数据方法由引擎解析。

以订单汇总为例。模型声明最低金额状态，代码用 Map 分组和 Set 去重，局部数组可以直接 sort。JSX 的 Table.rows 绑定字符串矩阵。用户移动滑块后，客户端将最新状态副本传入新的 QuickJS 上下文，验证求值结果后提交表格。计算内的集合随上下文释放。模型不能直接获得 DOM、宿主网络或持久化句柄。

浏览器 Worker 的接收端按发出请求时固定的输出声明复核回复。仅对已登记的原生引擎入口，控制器直接使用这一次校验后的新结果，避免在同一线程内再复制和遍历。自定义引擎、包装或覆盖的求值入口仍须复核，跨线程验证、QuickJS 隔离上下文、事务和提交前整树校验保持独立。

已知缺失声明和相关依赖可在编译期隔离。普通 JavaScript 的类型错误和调用错误由引擎判断。客户端拒绝失败的候选事务，继续展示已提交的版本。生成失败前如果已有有效快照，客户端仍可展示并操作该版本。

### 模型修复与提交

模型实验（离线与真实模式）显式启用 `new RuntimeController(answerId, engine, { recoverAppearance: true })`。独立运行时、固定程序回放与严格评测默认关闭恢复，便于识别本来不符合契约的输出。此设置由应用决定，模型无法通过返回的程序切换。

Shared 为明确标注的可选视觉字段提供恢复规则。编译器对字面量记录原文补丁。客户端在 QuickJS 求值后处理本轮产生的外观值，普通节点与动态列表遵守相同规则。客户端的恢复记录随状态、事件和整树一起提交，不改写表达式或原文。例如天数从 7 改到 6 后，若色调表达式从 `accent` 变成未登记的 `violet`，读数仍更新到 6 并使用默认色，调回 7 时恢复强调色。这个过程不请求模型。

严格入口仍拒绝非法输入。事件、资源、必填字段、超限结果和业务计算仍需完整验证。有共享数据依赖的图表与表格一旦计算失败，保留上一次完整结果并提示用户操作未生效。相互独立的展示叶节点在 React 绘制失败时只在出错的位置显示提示，邻近控件可继续操作。[故障归因与恢复案例](model-evaluation.md#故障归因与恢复案例)

真实回答的主生成和局部修复共享一条 SSE 连接。Server 的 [RepairCoordinator](../apps/server/src/model/repair/coordinator.ts) 在已确认块边界后异步启动修复，每条回答的批次数上限由 IUI_REPAIR_MAX_REQUESTS 配置，任一时刻只允许一批在途。按原始区间去重，候选数量按本批报告，修复记录跨批累计。主生成可以继续发出增量，修复也可在主流停顿时发布。两路只在更新编译状态和写 SSE 时排队。主流结束后等候修复完成，取消时终止两路。

[RepairSession](../apps/server/src/model/repair/session.ts) 对照最新已编译前缀重新检查目标；模型只能给出候选值。Babel 校验原表达式结构和变量，Server 从原文构造新版本，校验已有节点、绑定、写权限及状态。修复记录用原始 UTF-16 坐标，主生成的原始文本不会改变。客户端用当前输入试算，成功才提交新版本和记录。修复动作不回传用户操作。

真实模式中的源码侧栏默认收起。切换原文与有效源码或定位修复记录都在同一轮回答内完成，不会重新挂载回答或发起模型请求。

### 客户端执行边界

TypeScript 控制器持有每条回答的程序、状态、绑定和最后有效树。ExecutionEngine 接收计算文本、结构化状态副本、允许的输出名和从绑定字段推导的集合类型。替换引擎需复用状态、类型和版本测试。动态子树沿用 React 协调，根据模板位置与稳定键定位实例。见[动态视图与结构化状态](dynamic-views.md)。普通组件扩展不增加脚本权限。

例如图表传入 `values={[64, rate]}`，Babel 负责解析整个数组。项目编译器识别纯字面量和需要求值的表达式。后者由 ScriptScope 核对引用与权限，按组件元数据建立绑定目标。模板占位只用于静态校验，消费者不应直接渲染。QuickJS 按标准 JavaScript 语义计算数组。运行时按目标字段验证集合输出，图表的 `values` 必须是稠密的有限数值数组。Worker 与宿主执行数据边界校验，单次求值结果不超过 64 KiB。注入真实值后再校验整个 UI 树。一旦数值或表格形状不合法，状态和界面都不提交。

QuickJS 在专用 Worker 中按次创建隔离上下文。运行时先捕获内部编译入口，再移除动态代码和模块能力并冻结可达内建对象。局部数据可以修改，状态与结果通过有界纯数据通道传递。只有声明为选项的集合允许由 `label` 和 `value` 组成的同质记录数组。函数与引擎句柄留在隔离环境。

| 对象 | 限制 | 实现 |
| --- | --- | --- |
| 原始回答 | UTF-8 最多 64 KiB | [内容输入](../packages/compiler/src/program.ts) |
| 程序快照 | 最多 256 KiB。静态模板最多 1024 个节点、64 层 | [程序输入校验](../packages/protocol/src/program-input.ts) |
| 单次 QuickJS 求值 | 16 MiB 内存、256 KiB 栈、100 ms 执行时限 | [QuickJS 适配](../packages/runtime/src/quickjs.ts) |
| Worker | 启动时限默认 5 秒，单个请求 1 秒，必要时终止并按需重建 | [Worker 引擎](../packages/runtime/src/worker-engine.ts) |
| 状态与结构化输出 | 分别受 64 KiB、32 层、4096 条目约束。动态结果计入输出预算 | [状态校验](../packages/protocol/src/state-data.ts) · [输出校验](../packages/runtime/src/output-values.ts) |

容量上限和执行时限同时生效。Worker 时限还包含通信等开销。程序验收需实际操作控件，核对业务计算与失败后的恢复。复核旧答时，用原始输入按目标版本重新编译再比较结果。[动态视图与性能](dynamic-views.md#交互性能与等价性)

## 6. 代码目录

| 路径 | 查阅内容 |
| --- | --- |
| [apps/server/src](../apps/server/src/) | 请求、中间件、SSE、固定回放、模型适配、提示词与修复 |
| [apps/client/src](../apps/client/src/) | 组件预览、模型实验、程序回放、流式消息与诊断 |
| [packages/protocol](../packages/protocol/src/) | 元数据、状态与视图类型、程序和消息校验 |
| [packages/parser](../packages/parser/src/) · [packages/compiler](../packages/compiler/src/) | 内容分块、源码位置、依赖分析、程序与动态模板生成 |
| [packages/runtime](../packages/runtime/src/) | Worker、QuickJS、事件分发、状态事务和节点复用 |
| [packages/renderer-react](../packages/renderer-react/src/) | 组件注册与 React 协调 |
| [packages/components](../packages/components/src/) · [packages/design-system](../packages/design-system/src/) | 基础组件、样式、主题与令牌 |
| [fixtures](../fixtures/) · [tests](../tests/) | 固定输入、浏览器测试和模型评测。单元测试也与实现同目录存放 |
| [openspec](../openspec/) | 工作流配置、现行规格和已归档变更 |
