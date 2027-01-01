# Intelligent UI Lab 架构设计

服务端随模型输出编译 JavaScript 界面程序。客户端在 Worker 内用 QuickJS 运行它，按当前状态生成受控界面更新。React 只接收通过校验的组件树和事件接口。流仍在生成时，用户可以操作已就绪的控件，后续内容首次出现便使用最新输入。

## 1. 总体架构

开发和预览由 [Vite 插件](../apps/client/vite.config.ts)挂载同源 [Node 中间件](../apps/server/src/middleware.ts)。静态构建只提供客户端，部署时还需提供相应的 [HTTP 接口](../apps/server/README.md#http-接口)。一次生成从当前问题和选定的模型设置开始，回答之间没有对话历史或共享运行状态。

开发模式下，[Vite 插件](../apps/client/replay-api.ts)按请求从服务端模块图加载中间件。入口或工作区依赖发生变化后，新请求使用更新的处理函数，在途响应、暂停会话和并发计数由同一监听服务保留。加载失败时返回 503，代码修复后可重试。构建预览在启动时加载一次。

[模型实验](../apps/client/src/model/ModelPage.tsx)首次打开后持有当前回答的传输、沙箱和记录，站内切页通过 React Activity 暂停视图副作用，后台继续接收流。下一次有效提交替换会话。刷新页面或关闭标签页时释放资源，实验内容不会自动写入持久存储。

| 入口 | 数据从哪里开始 |
| --- | --- |
| 首页和 `#model` | [模型实验](../apps/client/src/model/ModelPage.tsx)走 SDK、编译、SSE、执行和渲染全链路。离线模式用本地 SDK 传输替身 |
| `#stream` | [固定源回放](../apps/server/README.md#固定源回放)从已知原文开始，保留分块、编译和 SSE |
| `#runtime` | [程序回放](../apps/client/src/runtime/ReplayPage.tsx)从快照开始，检查求值和状态更新 |
| `#components`、`#lab`、`#coffee-festival` | [工作区](../apps/client/src/playground/Playground.tsx)展示组件树或组合示例，按样例保留编辑和预览状态 |

模型实验的[检查器与本地回放](model-evaluation.md#页面检查器与本地回放)记录原文、程序、诊断和本地操作。导入时在独立控制器中重放，通过校验后切换数据源。关闭回放后回到原会话。服务端从同一份本机配置读取 API 根地址和凭据，按回答固定连接参数。模型查询、生成与修复共用 [SDK 客户端工厂](../apps/server/src/model/openai-client.ts)。浏览器设置接口仅返回公开字段，提交问题不能覆盖地址。见[模型配置](../apps/server/README.md#模型配置)。

## 2. 职责与依赖

| 所属层 | 职责与边界 |
| --- | --- |
| Shared | 定义两端共用的[组件元数据](../packages/protocol/src/component-metadata.ts)、[程序结构](../packages/protocol/src/types.ts)、事件和[流消息](../packages/protocol/src/stream.ts)，不依赖两端实现 |
| [Server](../apps/server/README.md) | 调用模型，处理组件查阅与修复请求，按生成进度通过 SSE 发送原文、程序快照和诊断 |
| Server · [Parser](../packages/parser/README.md) | 识别三种协议的内容边界，保留原文位置，区分展示文本、可执行脚本与 JSX |
| Server · [Compiler](../packages/compiler/README.md) | 借助 Babel 转换 JSX，生成 JavaScript 程序和授权声明，定位故障并复核修复范围。编译时不执行模型代码 |
| Client · [Runtime](../packages/runtime/README.md) | 持有回答状态和版本，调度隔离求值，校验实际写入与组件树，原子提交状态、树和事件绑定 |
| Client · [QuickJS](../packages/runtime/src/quickjs.ts) | 在 Worker 中执行 JavaScript，返回受限数据。渲染时生成组件树，事件回调执行时收集实际写入 |
| Client · [Renderer](../packages/renderer-react/src/tree-renderer.tsx) | 将已校验的树映射为 React 组件，转发用户事件。基础组件负责外观、焦点与手势 |

### 从回答到界面

[OpenAI 的工程介绍](https://openai.com/index/how-we-built-intelligent-ui/)给出了服务端随流构建 JavaScript 程序、临时补齐标签、客户端隔离执行和协调、平台渲染的分工。下图中的传输格式、工具和权限检查是本项目的实现选择。

```mermaid
flowchart LR
  source["A / B / C"] --> compiler["Parser + Compiler"]
  compiler -->|"SSE · JS 程序和授权表"| controller["RuntimeController"]
  controller -->|"当前状态 + 程序"| guest["Worker · QuickJS"]
  guest -->|"有界纯数据"| check["校验、协调、原子提交"]
  check --> renderer["React 组件"]
  renderer -->|"受控事件"| controller
```

**一次渲染只执行一份程序。** 服务端将固定 JSX、Markdown、条件与列表函数编译为同一词法作用域中的[组件工厂调用](../packages/compiler/src/render-program.ts)。例如 `items.map(renderRow)` 和旁边的汇总值读取同一轮初始化的数据。程序以当前状态为输入，返回命名计算结果和 `$ui`。后者包含每个节点的类型、稳定 ID、实际属性与子项。隐藏的 Show 不创建子项。

[第二版快照](../packages/protocol/src/validate-program.ts)封装 JavaScript 函数体、状态初值、结果类型与权限。站点声明只用于核对组件类型、计算字段和读写权限，不含组件层级、属性值或插入点。服务端另外保留本轮编译计划，供临时闭合、源码诊断与修复审核使用。它不会随 SSE 下发。外层消息仍为版本 1，旧的第一版程序不再执行。

[Runtime](../packages/runtime/src/render-program.ts)检查实际返回的节点、字段、控件读取与授权。动态回调只在客体内存在，客户端根据业务键路径分配事件 ID。用户触发事件后，控制器检查当前版本和实例，按路径重建回调。普通事件的状态域以本回答声明为界。裸 setter 只写它对应的状态，修复产生的新事件另受服务端授予的范围限制。客体只在事件中收集实际写入，宿主逐键验证，再用新状态执行完整渲染。通过验证后，[协调器](../packages/runtime/src/reuse-tree.ts)在同一父级内按类型和稳定 ID 复用未变的子树、属性和子项数组。React 按此身份更新界面，保留输入焦点与选区。

先前的实现由客户端按照模板和属性映射组装界面。后来增加了 JavaScript 渲染入口，仍需宿主解析节点编号。改为完整程序后，宿主只需验证结果，代价是沙箱需要传出完整树。普通输出和界面分别计量，防止界面占用状态与事件的额度。

### JavaScript 语义交给引擎

选择实现方案前先明确可验证的契约、证据的取得时机、无法判定的情形和误判代价。程序只能证明契约范围内的事实。调用形式、同名变量和有限输入不足以证明业务意图或所有路径等价。权限无法确认时不授予，业务证据不足时标记未确认。每项强制限制都要有等价实现和越界反例。

Babel 提供语法、词法作用域和代码生成，QuickJS 执行标准 JavaScript。编译器处理组件映射、状态与事件、依赖、恢复和授权。例如 `items.filter(Boolean).map(…)` 中，编译器把 JSX 转为已登记的组件工厂。方法调用与作用域内的标准语言行为由引擎处理。中间层曾重复定义调用与绑定规则，误拒合法的筛选、成员方法和解构。见[早期编译与恢复实验](model-evaluation.md#早期编译与恢复实验)。

遇到新的表达式错误，分别检查 Babel 解析、QuickJS 求值和完整编译链路。若工具均支持该语法，回到组件契约、[全局能力](../packages/protocol/src/native-globals.ts)、[事件授权](../packages/compiler/src/program.ts)、[实际写入校验](../packages/runtime/src/event-writes.ts)和资源预算定位。修正规则时覆盖原始写法、等价写法和越权反例。通用语义优先交给成熟工具，避免为标准方法逐个增加允许项。

### 单题内的文档查阅

[生成指令](../apps/server/src/model/prompt.ts)先提供完整能力索引、基本约束和最小示例。模型可按组件名或功能组查阅详细字段。显式查阅把选择权留给模型，同一条回答内按需补充细节，同时保留全量指令作为离线对照。查阅工具只读共享目录，所有工具上下文均限于本题。调用顺序与计费见 [Responses 请求与指令](../apps/server/README.md#responses-请求与指令)。

### 局部修复的职责边界

| 负责方 | 核对内容 |
| --- | --- |
| 编译器 | 哪个完整单元失效，依赖哪些词法声明，哪些视图受到连带影响 |
| 服务端 | 哪些位置可修改、哪些上下文可发送，候选是否仍符合最新前缀和本轮权限 |
| 修复模型 | 根据原始需求提出局部修改，无法确定时可以放弃 |
| 客户端 | 候选能否沿用最新输入、保留已有控件及权限，模拟新控件时绑定状态与控件读数是否随输入变化 |

确定性修正先在本地完成。启用模型修复后，独立且完整的错误单元在能限定编辑边界、权限和上下文时可提出修复。精确策略用于缩小范围，通用单元策略覆盖未预先登记的错误。诊断用来定位问题，已有效的字段仍需独立查验。**修复请求与执行授权分别核对。** 候选必须经过重编和隔离试算，业务公式仍需独立验收。见[编译恢复](../packages/compiler/README.md#流式恢复)和[验收标准](acceptance-criteria.md)。

### 为什么状态与虚拟机分离

回答级 Worker 接收请求，每次求值创建新上下文。客户端持有可序列化状态，动态事件用稳定业务键重建该行的回调。这样流式替换、失败回滚和回放都可基于显式的数据快照。代价是每次事件要重建相关计算与回调。见[交互性能与等价性](../packages/runtime/README.md#交互性能与等价性)。

## 3. 组件与默认样式

Shared 从同一份声明生成静态树的 `fields` 和模型 JSX 的 `jsxFields`。例如静态 `Value` 可以用 `source` 引用控件，模型 JSX 用 `value` 表达式。模型声明允许的语义字段，默认范围等组件行为由契约定义，Client 实现默认外观。表达式求值后仍要检查跨字段关系，例如图表序列和标签长度。[组件元数据](../packages/protocol/src/component-metadata.ts) · [组件属性参考](component-reference.md)

### 组件默认视觉规范

主题与组件样式实现使用[设计令牌](../packages/design-system/src/styles.css)。渲染适配只读取该类型登记的自有数据属性，由可信组件构造 DOM 属性和回调。读数和显式指定的业务文本共用 formatNumber，复制组件逐字复制，禁止根据同值猜测精度，状态与私有回放保留原值。见[组件选型与视觉规范](component-inventory.md)。

## 4. 从源文本到用户操作

1. [回答协调器](../apps/server/src/model/answer.ts)收到 `POST /api/answer`。模拟模式与真实模式共用 Responses SDK 和编译链路，查阅或过程消息在正文前单独处理。A 使用混排文本，B 使用 Structured Outputs，C 使用 CFG 工具输入。三组的边界和例子见[解析器](../packages/parser/README.md)。
2. 解析器保留原文位置，待脚本块完整才提交。容器可用临时闭合取得语法树，让完整且依赖就绪的子树先发布。每个可用前缀都能编译为独立程序。新版本沿用原文位置预留的身份，真正闭合后再按原文校验。见[流式恢复](../packages/compiler/README.md#流式恢复)。
3. [接收端](../apps/client/src/stream/use-answer-stream.ts)核对回答标识、消息时序与递增版本。B、C 的临时 Markdown 预览独立于程序版本，由正式快照接替。预览和正式快照共用 [React Markdown 与 remark-gfm](../packages/components/src/markdown.tsx)，表格和只读任务列表等扩展不改变宿主权限。取消或断流时清除预览，保留最后通过验证的界面。见 [SSE 消息](../apps/server/README.md#sse-消息)。
4. [控制器](../packages/runtime/src/controller.ts)用当前状态试算快照，同名且顶层类型兼容的状态继续沿用。运行时协调后交给 React 绘制，版本号只表示发布顺序。把版本号当作组件键会重挂载输入，丢失焦点与选区。
5. [事件入口](../packages/runtime/src/control-events.ts)核对版本、节点、载荷和授权。写入状态后重新求值，状态、视图与绑定作为一个事务提交。编辑控件可以先回显，验证计算成功要等独立读数和操作记录。见[事件与回调](../packages/runtime/README.md#事件与回调)。

[温度固定回放](../fixtures/source.ts)可验证完整流程。在 V2 暂停时将滑块设为 30°C，再继续接收换算逻辑。重复的 V2 和旧的 V1 被忽略，V4 的华氏读数首次显示 86°F。真实模式的版本数由各块和依赖何时就绪决定。

## 5. 恢复、隔离与复核

编译时隔离依赖缺失和明确出错的局部单元，尽可能发布独立内容。无法证明裁剪安全时挂起候选，保留有效程序和有界原文。跨块重复声明会停止发布新版本与正文预览。见[编译器的处理条件](../packages/compiler/README.md#流式恢复)。

服务端以不可变原文位置限制候选的编辑范围，在最新前缀重编并逐项比较根因。候选需保留已有效的内容和绑定，消除目标故障并排除新增根因。调用恢复后可能写入既有计算依赖的数据，即使当前读数相同也可能改变下次操作，因此按可证明的源码边界隔离，无法确认时保留旧程序，在合并时复核新激活的声明是否可能接触受保护的数据。模型可见范围、取消和用量见[局部修复](../apps/server/README.md#局部修复)。

客户端按最新输入试算，复核已有状态、节点和事件权限，并对适用的新控件运行隔离输入探测。没有观察到变化、值未回显或操作后控件消失只会产生观察记录，实际求值失败、过期、超限或越权拒绝提交。服务端只有单向响应流，无法读取浏览器状态和试算结果。服务端的生成终态与客户端的可见结果分别记录。候选遭拒且没有已生效的模型修复时，客户端可以在收尾尝试仅包含原文和本地修正的独立程序，保留后来到达的内容并报告部分完成。见[修复控件的隔离试算](../packages/runtime/README.md#修复控件的隔离试算)。

### 客户端执行边界

Worker 在 QuickJS WASM 中执行模型计算。跨边界只传有界纯数据，接收端再次校验实际 UI 树。沙箱没有 DOM、网络或宿主回调权限。可信组件按用户动作处理链接和复制，本地图片与地图使用登记资源。资源上限与接口见[运行时执行预算](../packages/runtime/README.md#执行预算)与[组件资源和交互边界](component-inventory.md#资源和交互边界)。

## 6. 代码目录

| 路径 | 查阅内容 |
| --- | --- |
| [apps/server](../apps/server/README.md) · [apps/client/src](../apps/client/src/) | 请求、模型适配、回放、设置与工作区 |
| [packages/protocol](../packages/protocol/src/) | 两端共用的类型、元数据及校验 |
| [packages/parser](../packages/parser/README.md) · [packages/compiler](../packages/compiler/README.md) | 源文分块、依赖分析、稳定身份和程序生成 |
| [packages/runtime](../packages/runtime/README.md) · [packages/renderer-react](../packages/renderer-react/src/) | Worker、状态事务、事件分发与 React 注册表 |
| [packages/components](../packages/components/src/) · [packages/design-system](../packages/design-system/src/) | 组件、样式、主题与令牌 |
| [fixtures](../fixtures/README.md) · [openspec/specs](../openspec/specs/) | 固定输入和现行规格 |
