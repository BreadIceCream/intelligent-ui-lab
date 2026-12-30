# Intelligent UI Lab 架构设计

**Client 持有回答状态，实现组件和默认视觉样式。** Server 将模型输出编译为程序快照，Shared 定义两端共用的组件与数据契约。用户操作已显示的控件时，客户端用最新状态重新求值和渲染。

## 1. 总体架构

```mermaid
flowchart TB
    Contract["Shared · 组件、程序、事件与消息契约"]
    subgraph Server
        Request["POST /api/answer"] --> Prompt["问题、组件索引与输出协议"]
        Prompt --> Provider["Responses SDK · 模拟或真实传输"]
        Provider -->|请求文档| Docs["只读组件文档"]
        Docs -->|仅本题的工具结果| Provider
        Provider -->|最终正文| Parser["分块与 Babel 解析"]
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
    Contract -.-> Docs
    Contract -.-> Compiler
    Contract -.-> Controller
    Contract -.-> Renderer
```

[模型实验](../apps/client/src/model/ModelPage.tsx)走完整链路。开发和预览时，[Vite 插件](../apps/client/vite.config.ts)挂载同源 [Node 中间件](../apps/server/src/middleware.ts)。部署静态构建还需另行提供这些接口。每条回答都从当前问题开始，不引用其他问答。项目不提供账号系统或通用远程资源服务。

复现问题时可以选择不同的起点。[流式回放](../apps/server/README.md#固定源回放)用固定源文替代上游生成，保留分块与编译。程序回放直接加载快照，验证执行与状态。组件库从一棵已知节点树开始，适合单独检查视觉与事件。[本地实验文件](model-evaluation.md#页面检查器与本地回放)则用记录中的程序和交互重新求值。

### 工作区与本机设置

[工作区](../apps/client/src/playground/Playground.tsx)在根路径与 `#model` 展示离线模型实验，`#components` 是组件库，`#lab` 和 `#coffee-festival` 分别直达实验评估和山野咖啡节。左栏包含品牌、目录和固定在底部的设置与主题按钮。首次访问默认收起两侧栏。开关固定在窗口两角，左右栏从视口边缘展开，分别滚动。窄屏选择目录项后收起左栏。

六个组合示例共用检查器开关。实验评估、山野咖啡节与组件库分别维护预览程序、编辑草稿和事件，切换时沿用开关并展示所选样例的数据。模型实验以本轮回答为边界，单独保存检查器状态。切换侧栏不重新挂载回答。每个模拟场景与真实用例各有独立草稿。

[设置上下文](../apps/client/src/settings/context.tsx)只保留公开参数。打开设置或切换真实模式时读取本机服务。密码框中的新密钥仅在用户测试或保存时发送到同源设置接口。服务端独立验证模型清单与参数，按系统用户和工作副本隔离持久配置。每条回答使用开始时选定的模型、推理强度与预算，后续设置不改变在途回答。主生成的 `reasoningEffort` 仅随真实问题提交。修复单独使用配置里的 `repairReasoningEffort`。两者共用[五档取值](../packages/protocol/src/reasoning.ts)，不按模型 ID 推断支持情况，未选择时省略 SDK 参数。密钥不进入问答、快照、浏览器存储或回放。详见[存储与迁移](../apps/server/README.md#存储与迁移)。

## 2. 职责与依赖

| 所属层 | 负责的决定 | 数据流与边界 |
| --- | --- | --- |
| Shared | 组件、字段、行为默认值、事件与程序的共同含义 | [组件元数据](../packages/protocol/src/component-metadata.ts)、[程序结构](../packages/protocol/src/types.ts)和[流消息](../packages/protocol/src/stream.ts)均可跨端校验，不依赖两端实现 |
| Server | 怎样描述可用能力、分块、检查引用与权限、生成稳定节点、隔离和修复错误 | [指令构造](../apps/server/src/model/prompt.ts)读取 Shared，[回答协调器](../apps/server/src/model/answer.ts)发布快照、原文和诊断。服务端不执行模型代码 |
| Client | 根据本轮用户输入计算什么、能否提交、如何呈现 | [控制器](../packages/runtime/src/controller.ts)持有状态和最后有效版本。隔离引擎计算，React 与组件库管理视图、外观、焦点和手势 |

### JavaScript 语义交给引擎

**Babel 负责语法、词法作用域分析和代码生成，QuickJS 负责执行标准 JavaScript。** 自定义编译器只处理项目特有的组件映射、状态与事件、依赖、恢复和权限边界。不得自行实现通用语言语义或用逐方法白名单限定 JavaScript 子集。

以 `items.filter(…).map(…)` 生成商品列表为例。[动态 JSX 编译器](../packages/compiler/src/dynamic-view.ts)把 JSX 转为组件工厂调用，登记属性、模板和允许写入的状态。筛选、函数调用、成员查找与解构由 QuickJS 执行。曾经误拒 `filter(Boolean)`、`includes` 与局部解构的原因是中间层重复定义了调用与绑定规则。[早期评测](model-evaluation.md#早期编译与恢复实验)

遇到新写法时，先用相同输入分别验证 Babel、隔离引擎和完整链路。若两种工具都支持，检查 UI 契约、[全局能力入口](../packages/protocol/src/native-globals.ts)、[写入授权](../packages/compiler/src/native-policy.ts)和预算。若项目误拒，修正产生误判的通用规则，补充原始写法、等价写法和越权反例。若工具本身缺少能力，优先评估工具配置、升级或成熟插件。

### 单题内的文档查阅

[Shared 分组](../packages/protocol/src/component-groups.ts)把组件页面的五大类与模型按任务查阅的小组关联起来。[指令](../apps/server/src/model/prompt.ts)给出索引、执行规则和最小示例。[适配器](../apps/server/src/model/provider.ts)按模型的动作推进同一问题，每轮只接收一种动作。

1. 模型有足够信息时，直接按选定协议提交正文。只有正文进入编译与修复。
2. 需要更多信息时，模型用 [`get_component_docs`](../apps/server/src/model/discovery.ts) 指定组件名、功能小组或二者组合。服务端核对增量、完成项与参数，再按请求顺序展开目标。新条目给出各自的 JSX 契约及示例，已读条目仅引用名称。
3. 服务端将本题、已核验的调用、工具结果和必要的推理续传项留在本次请求链内。新的查询可以继续补齐信息。查完整个目录或一次查询没有任何新增内容时，下一步要求模型直接给出结果。没有固定查阅轮数，不按题意猜测要开放哪些组件。

[查阅进度](../packages/protocol/src/stream.ts)在服务端、实时接收和回放中遵循同一规则。查阅发生在正文之前。服务端确认调用后发布没有参数的临时开始信号，校验完成后给出组件名、耗时和可用计数。聊天页的[查阅摘要](../apps/client/src/model/LookupActivity.tsx)只订阅活动状态和确认过的名称，按主题展示去重结果。时间、回执和诊断留在检查器。导入时从已完成记录恢复摘要，不播放查阅动画。文档接口没有读文件、读浏览器状态、运行生成代码或访问网络的权限。客户端收到原文后仅执行本地程序，交互不会触发查阅。额外修复请求由独立预算控制。

未设置真实请求超时时，项目不启动总倒计时。填写后，同一时限覆盖所有查询、正文与等待修复。每批修复可另设较短时限。停止操作和连接断开会取消在途工作。生成时限与客户端单次计算的资源限制互相独立。

### 局部修复的职责边界

| 负责方 | 要回答的问题 |
| --- | --- |
| 编译器 | 哪个完整单元发生故障，它读取哪些声明，哪些视图只是受它影响？ |
| Server | 可修改哪些位置，能提供哪些上下文，还剩多少预算，候选是否仍符合本轮权限？ |
| 修复模型 | 结合原始需求，怎样改这个局部单元才能恢复原意？没有把握时可放弃 |
| Client 与 Runtime | 在最新输入下，新控件能否真正改变可见值，原有界面、状态和权限是否保留？ |

**申请修复采用排除条件。** 可以唯一确定的修改先在本地完成。启用模型修复后，其他可定位的独立错误默认允许提出修改。专用策略只负责缩小编辑范围。没有匹配策略时继续按完整单元判断，原代码可以有错误，模型无需遵循预设修法。尚未完整的内容继续等待。不能独立授权、上下文涉及隐私、配置或预算不允许、重复和失效的任务不发送。

**诊断只定位问题。** 首条异常可能遮住其他错误。正常编译、修复申请和候选复核共用 Shared 的状态类型和 Babel 的词法关系，各字段独立核对。

**执行采用最小权限。** 每份候选独立核对读取、写入、宿主动作和已有结果。能申请修改不会自动取得任何执行权。指令、JSON 格式和语法检查都不能替代隔离试算。操作是否符合题意还需核对业务结果。

### 为什么状态与虚拟机分离

把整个回答和闭包长期留在虚拟机会增加流式替换、失败回滚与回放的难度。项目复用回答级 Worker，按次创建隔离上下文。状态作为数据由 Client 持有，动态事件在新上下文中重建回调。发生冲突时可用最新状态重试，代价是每次事件要重建相关计算和回调。[性能取舍与同输入对照](../packages/runtime/README.md#交互性能与等价性)

服务端编译、客户端执行与平台渲染的分工参考 [OpenAI 的工程介绍](https://openai.com/index/how-we-built-intelligent-ui/)。这里的快照格式、协议对照组和引擎是本项目的实现选择。

## 3. 组件与默认样式

[共享目录](component-reference.md)决定模型能用什么，**默认外观由 Client 实现**。以 A 组输入为例。

````markdown
```js live
const [c, setC] = useState(20);
```
<Box padding="md" gap="sm">
  <Slider label="摄氏温度" value={c} onChange={setC} />
  <Value value={c} unit="°C" />
</Box>
````

- 模型选择容器、控件、读数和语义间距。Shared 声明 `Slider` 默认范围为 0 到 100，明确传值优先。Server 检查静态字段、绑定与事件，Client 将计算结果填入模板，按契约应用默认值并检查范围、步长等跨字段规则。
- 同义字段沿用主流命名和共享取值。例如 `Button` 与 `CopyButton` 共用按钮变体。`Text.weight` 表示字重，`Divider.weight` 表示线宽，分别定义取值。`onChange` 直接接收校验过的新值，宿主事件对象不进入沙箱。
- Shared 从同一份声明派生两套字段视图。`fields` 描述静态树，`jsxFields` 供模型目录、普通与动态 JSX、模板校验和局部恢复共用。大部分组件共用同一对象。静态 `Value` 可引用控件，JSX 使用 `value` 表达式，不开放 `source`。
- 字段必填性只决定输入是否合法。局部修复默认保留叶节点，`preserveText` 标记需要保留的文字。对于显式允许装饰用途的组件，只有没有文案、动态依赖和交互的静态子节点可以合并。模型收到的最低保留数量和本地复核取自同一份分析结果。
- 修改颜色、圆角或焦点样式通常只需改 Client。扩展契约时同步元数据、校验、模型指令、注册表、[预设](../fixtures/README.md#自定义属性)和生成参考。[字段一致性测试](../packages/protocol/src/component-field-consistency.test.ts)检查取值和例外，[指令示例测试](../fixtures/prompt-execution.test.ts)用真实引擎核对计算结果。
- [树校验](../packages/protocol/src/validate-tree.ts)从字段域生成读取计划。普通标量按类型和枚举校验，日期、链接、表格与数值边界另查结构和关联条件。[React 注册器](../packages/renderer-react/src/tree-renderer.tsx)仅选取相应类型已登记的自有数据属性。事件标识通过适配层转换，受信组件显式构造宿主属性。组件的颜色与圆角默认由主题决定，未声明的样式不进入视图。

### 组件默认视觉规范

按[组件选型与视觉规范](component-inventory.md#默认视觉规范)使用[设计令牌](../packages/design-system/src/styles.css)。标题、分组与正文有清晰层级。浅深色、窄屏、文字放大、增强对比和减少动态效果均需验证。指针点击不留焦点外圈，键盘导航保留可见提示。模型可使用语义属性，不能传任意 CSS、HTML 或宿主回调。

### 数值与业务复制

计算和状态保留原始精度，读数由 Client 格式化。业务复制与当前可见数字共用显示精度，例如界面显示 $18.48，复制的 JSON 金额为 `18.48`，保留数字类型。[复制作用域](../packages/components/src/copy-scope.tsx)为每棵树独立登记读数与输入。用户精确输入、原文、有效源码和私有回放保留原值。自由文本中无法唯一匹配的字段按[读数与业务复制规则](component-inventory.md#读数与业务复制)处理。

## 4. 从源文本到用户操作

在[温度回放](../fixtures/source.ts)暂停后把滑块调到 30°C，后续华氏读数应首次出现就显示 86°F。下图省略重复发送的旧版本。真实回答的程序数量取决于各块和依赖何时就绪。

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

### 输入与传输

1. [模型请求](../apps/server/src/model/provider.ts)仅使用当前问题。模型指令从 Shared 生成，包含组件字段、能力限制与通用示例。模拟模式走本地 SDK 传输，真实模式接收 Responses 流。[输出项阶段](https://developers.openai.com/api/docs/guides/reasoning#phase-parameter)明确为 `commentary` 的消息不进入模型正文。生成与修复共用[输出项校验](../apps/server/src/model/output-items.ts)。真实消息有编号但阶段待定时先暂存，已确认的正文与工具增量直接交付。固定回放改走 `/api/replay` 和 `/api/resume`。[HTTP 与 SSE 接口](../apps/server/README.md#http-接口)
2. [解析器](../packages/parser/README.md)保留原始位置。A 接收 Markdown、独立的 `js live` 围栏与 JSX。普通代码围栏只展示。B 从严格 JSON 取内容块，C 从 CFG 工具输入取块。三种协议都等脚本完整后再编译。B、C 的 JSX 块可以有多个根，块内已就绪的子树也可独立发布。
3. [编译器](../packages/compiler/README.md)从原文位置预留身份，绑定已就绪的组件。`root` 是静态模板，`states` 给出初值，`source` 与 `outputs` 定义计算与导出。`targets` 指定属性映射，`bindings` 指定控件事件，`views` 指定动态子树的模板和位置。
4. [发送端](../apps/server/src/sse.ts)按客户端能力协商 gzip，保留完整事件。首条原文、正文预览、程序、诊断、修复和终态及时刷新，后续相邻原文增量在 8 ms 或约 8 KiB 内合批。逐字节回放不压缩。
5. [接收端](../apps/client/src/stream/use-answer-stream.ts)检查 `answerId`、`schemaVersion` 与消息时序。`program.snapshot` 是完整程序，每份快照都有递增的 `version`。重复或过期版本不能重置用户输入。终态、取消和断流都保留最后通过验证的界面。

### 边生成边阅读

真实模式的 `model.delta` 用于核对原文。B、C 还可发送 `markdown.delta` 预览确定属于正文的连续前缀。[块解码器](../packages/parser/src/blocks.ts)等待未完成的 JSON 转义、UTF-16 代理对和可能属于 CFG 结束标记的尾部。临时正文按块内偏移接续，不触发求值、不增加程序版本，也不进入回放文件。

与[官方文章](https://openai.com/index/how-we-built-intelligent-ui/)的思路相同，解析器可以临时补齐已识别的容器结束标签。Babel 解析后，节点位置映回原文，临时标签不能进入源码、诊断或修复范围。编译器统一检查表达式、声明依赖和 Shared 的完整子项约束，不为每种组件单独编写发布时间规则。例如在同一张卡片里，先到的完整滑块可以操作，仍缺面板的页签组要等到齐。正式封口仍须严格校验。

[流式视图](../apps/client/src/model/StreamPreview.tsx)在第一段可见内容出现前提示正在生成，随后只渐显新到文字和新分组。已就绪的控件可以直接操作，正式快照接替预览时不会重复显示。取消或终止时清除临时尾段。用户上滚、选字或操作控件时暂停自动跟随，可通过向下按钮回到最新内容。[阅读位置](../apps/client/src/model/use-reading-position.ts)

### 程序提交和本地操作

控制器按回答合并同名且顶层类型兼容的状态。试算期间收到新输入时，用最新值重算。程序版本控制次序，React 按节点身份协调。用版本号作组件键会使输入框重挂载，丢失焦点和选区。

[输入视图](../apps/client/src/runtime/RuntimeTree.tsx)可以立即回显正在编辑的值。此时相关费用、图表和表格仍是上次提交的结果。验收时应同时等待独立读数与操作记录，不能仅用输入框回显判断计算是否成功。

以采购单行上移为例。[事件入口](../packages/runtime/src/control-events.ts)检查版本、节点、事件标识、禁用状态、活动面板和载荷。直接 setter 使用已校验的值，复杂回调在 QuickJS 中按模板和业务键重建。控制器只接受授权写入，重算整树后一次提交状态、事件和视图。重排行继续对应原业务项，删除后旧事件失效。参见[带键列表与结构化状态示例](../packages/runtime/README.md#动态视图与结构化状态)。

静态控件用 [`targets` 读值和 `bindings` 写入](../packages/runtime/README.md#事件与回调)。直接读取状态时，控件与事件指向同一绑定。派生读取时，Babel 追踪词法引用，编译器只核对授权的依赖和写入范围。可以用表达式从选项中挑选有效项，再由 `onChange` 写回原选择。集合变化本身不会触发写入。状态、回调和组件身份沿用原程序格式。

## 5. 恢复、隔离与复核

### 流式恢复与局部修复

| 观察 | 处理与提交条件 |
| --- | --- |
| 内容尚未完整 | 暂缓依赖后置声明的节点和依赖完整直接子项的容器。例如 `Tabs` 收齐面板后再校验数量。无关内容继续提交 |
| 确定的局部错误 | 编译器按元数据移除非法的可选视觉字面量。已闭合脚本末尾的特定模板分隔符错误须经 Babel 确认并重新严格解析，不猜测业务公式 |
| 求值后外观值无效 | 模型实验及其本地导入启用 `recoverAppearance`，只对已登记的可选视觉字段应用默认样式并记录。固定程序回放和严格评测默认关闭 |
| 已隔离的整单元错误 | 完整的 JSX 子树或独立声明有可核对的编辑范围时，允许模型提出局部修改。未登记过相同错误仍可获得修复机会 |
| 引用或语法缺失 | 隔离被影响的计算与视图。不能安全裁剪时挂起候选，保留有效程序和后续原文。在符合条件且已启用时请求局部模型修复 |
| 已发布后遇到跨块重复声明 | 编译器定位冲突。修复会话停止提交新版本，保留最后有效界面和用户输入，继续接收有界原文和已知用量。重复声明的业务意图无法唯一判断 |
| 权限、资源、数据或事务校验失败 | 拒绝不合规候选，不提交部分写入。绘制阶段的独立叶节点异常在相应位置提示，其他控件仍可用 |

Shared 的 `RepairTargetInput` 定义编译器到服务端修复请求的最小投影，包含目标标识、编辑类型、片段、可用名和必要上下文。完整语法树、用户当前状态与编辑坐标由各自的本地模块保留。`repair.decision` 仅携带封闭的原因、可选的阻断类别和原文行列，每轮最多 128 条，独立于 `repair.status` 的实际请求次数与用量。旧记录缺少这一事件时不推断原因。

[修复协调器](../apps/server/src/model/repair/coordinator.ts)可在主流继续时异步处理已确定的目标，每条回答同时最多一批。仍可能由后文补全的普通缺名表达式等主流结束再判断。模型仅能按严格结构提交候选或放弃。[引用位置](../packages/compiler/src/reference-sites.ts)来自依赖遍历时的 Babel 绑定信息，不按外层函数名选择策略。状态名有投影上限，先判断真实绑定，再为字段已有依赖保留位置。调用前必读的静态对象或数组缺名允许隔离，其他参数和接收者的副作用照常检查。不能证明时仍暂停发布。

[局部编辑策略](../packages/compiler/src/reference-edits.ts)为简单读取提供可见状态名。关联简写交给模型返回局部属性源码或放弃。只合并明确配对的相邻简写，保留不相关字段。跨范围的组须一起验证。键序、依赖、状态可见性及修改范围由本地核对。请求只包含问题与必要的局部上下文，不回传用户操作。

固定数值属性先用[属性规则](../packages/compiler/src/expression-rules.ts)检查数字字面量、计算预算与表达式结构，再用 Babel 静态求值，不引入可调用能力。[单选标识修复](../packages/compiler/src/option-edits.ts)处理另一种情况。只有选项语义需要模型理解，Babel 负责核对绑定用途。收尾确认标识只控制这一个控件，模型可选一个已有显示名或放弃。服务端只重建选项，保留标签顺序、初始状态与重置逻辑。

[通用单元定位](../packages/compiler/src/unit-targets.ts)选择完整子树或独立计算。[作用域索引](../packages/compiler/src/repair-scope.ts)从 Babel 读取程序级绑定，识别受阻声明和局部遮蔽。已识别的声明即使暂时无法运行，依赖它的元素仍须等上游先恢复。读取名称不授予调用或写入权限。

[控件绑定](../packages/compiler/src/control-binding.ts)统一判断直接状态、派生读取、回调与事件写集合。[只读字段](../packages/compiler/src/binding-evidence.ts)按同样的规则分别核对读取、事件和选项，避免无关属性先报错就扩大或缩小编辑范围。请求中的 `scope.fixedProps` 只增加按原顺序排列的控件类型与字段名。模型可以重组组件，获准时还能声明新的局部状态。服务端负责插入位置和协议编码，新状态不能捕获其他单元的自由引用。

[动态视图](../packages/compiler/src/view-recovery.ts)按表达式隔离显示，按独立元素申请修复。只在实际发生故障的表达式中检查其余位置。候选在原始外层作用域里预检，其余已知故障只在这次预检的副本中临时排除。外层代码留在本地。每批仍要重编最新完整前缀。[服务端复核](../apps/server/src/model/repair/review.ts)把故障对应到不可变原文，核对确有旧故障消失且未引入新错误。脚本挂起后首次可以检查的视图单独处理。多个独立故障可逐个消除，未就绪的列表仍保持隔离。后续追加复用已经核验的前缀，既有节点和事件保持身份。

[修复会话](../apps/server/src/model/repair/session.ts)按原文区间去重。先预检，再占用调用额度。提议早于首份可显示内容时暂存，等下个完整边界复核。[合并检查](../apps/server/src/model/repair/review.ts)在最新前缀上重新确认授权，按组试编译并把剩余根因映回原始 UTF-16 区间。错误总数减少仍须排除新增根因。独立单元首次出现可纠正的静态校验错误时，可在同一预算内带诊断重试一次。先处理新目标。范围平移不代表授权变化，内容、依赖或权限发生变化时拒绝过期建议。

[隔离与写入分析](../packages/compiler/src/dependency-effects.ts)复用 Babel 的作用域和调用关系。隔离时，若调用必定在求值实参时因缺名中止，该调用体尚未执行。修复时，调用可能恢复执行。若它会显式改写已有计算所依赖的数据，当前读数相同也可能改变按钮下一次点击的结果。已知直接风险在请求前排除，主流后来补充的下游写入在合并时拦截。未知方法的业务效果仍须用交互验证。

[客户端](../apps/client/src/stream/repair-publications.ts)在首次应用或重试尚未生效的模型修改时，按最新输入试算。[提交保护](../packages/runtime/src/preserve-visible.ts)核对已有状态、控件、读数与写入权限，允许补充节点和续写正文。[隔离输入验证](../packages/runtime/src/repair-interactions.ts)按前后活动节点和事件身份找出新恢复的可操作控件，覆盖补回普通声明后出现的控件与动态列表项。模拟操作不进入模型请求、用户状态或回放。服务端无法从单向流获知试算结果。如果首批候选后还有新内容，收尾最多复编一次无模型修改的原文。比较时保留动态视图、状态和绑定，允许同一 Markdown 节点追加正文。`repair.baseline` 仅在可保留原程序时提供，可含该分支的本地修正。只有先前候选遭拒且没有已生效的模型修复时，客户端才尝试这份程序。成功时独立后文可见，回答仍为部分完成。已有生效修复时保留原版本，避免回退用户操作。

服务端可用 `answer.error` 和 `partial: true` 表示部分完成。若客户端拒绝了模型修改，即使服务端报告生成完成，客户端仍按可见内容判定部分完成或失败。回放保留两种结果，导入时用同样的保护复核实际试算过的程序。预算、取消和用量见[局部修复](../apps/server/README.md#局部修复)，实测见[故障归因](model-evaluation.md#故障归因与恢复案例)。

修复请求的计时与应用结果分开。[服务端](../apps/server/src/model/repair/coordinator.ts)用同一时钟测量请求起止点及主生成流的结束点，只累计与主流结束后区间重叠的请求时间。[检查器](../apps/client/src/experiment/summary.ts)区分查阅、最终生成和各批修复的 Token，额外等待只用服务端实测值。修复模型名仅保留在私有记录中。主生成和修复可能并行，不能用两个时长相加估算用户等待。详见[运行记录](model-evaluation.md#页面检查器与本地回放)。

### 客户端执行边界

[专用 Worker](../packages/runtime/src/worker-engine.ts)只在 [QuickJS WASM](../packages/runtime/src/quickjs.ts) 内执行计算。宿主页面和 Worker 自身不直接求值模型源码。受限客体没有 DOM、存储、网络、动态编译和模块加载能力。函数与引擎句柄留在客体中。跨边界传递有界纯数据，并按原请求声明复核返回字段和类型。填入模板后还要验证实际 UI 树，包括图表长度和表格行宽。

客体全局以[共享的原生计算清单](../packages/protocol/src/native-globals.ts)为准。结构化状态更新助手使用 `Reflect.ownKeys`，仅保留这一个冻结的方法，旧快照仍可执行。宿主接口、密钥和跨回答状态不会传入。链接和复制由可信组件响应用户动作，模型不能自行触发。候选在每次求值后检查是否仍然有效。取消、用户写入或更高版本到达后，原基线不再启动后续求值。

`Image` 只引用登记的本地资源，`GeoMap` 使用离线轮廓。`Link` 仅允许静态 HTTPS 地址，`CopyButton` 需用户主动触发，脚本无法获得相应权限。

| 对象 | 限制 | 实现 |
| --- | --- | --- |
| 原始回答 | UTF-8 最多 64 KiB | [内容输入](../packages/compiler/src/program.ts) |
| 程序快照 | 最多 256 KiB。静态模板最多 1024 个节点、64 层 | [程序输入校验](../packages/protocol/src/program-input.ts) |
| 单次 QuickJS 求值 | 16 MiB 内存、256 KiB 栈、100 ms 执行时限 | [QuickJS 适配](../packages/runtime/src/quickjs.ts) |
| Worker | 启动时限默认 5 秒，单个请求 1 秒，必要时终止并按需重建 | [Worker 引擎](../packages/runtime/src/worker-engine.ts) |
| 状态与结构化输出 | 分别受 64 KiB、32 层、4096 条目约束。动态结果计入输出预算 | [状态校验](../packages/protocol/src/state-data.ts) · [输出校验](../packages/runtime/src/output-values.ts) |

容量上限和时间限制同时生效。Worker 时限含通信等开销，故障会话可以按需重建。替换引擎时须通过相同的状态、事件与失败回滚测试。

### 实验记录

每次提交建立独立[内存记录](../apps/client/src/experiment/journal.ts)。生成结束后的交互仍计入本轮，记录失败不会改变业务事务。右侧检查器复用该记录展示程序版本、修复、用量与诊断。脱敏摘要只保留安全字段。私有回放包含原文和用户操作，[导入器](../apps/client/src/experiment/replay.ts)在独立控制器中重放并交叉验证。[模型实验页](../apps/client/src/model/ModelPage.tsx)在验证完成后切换回答区与检查器的数据源，保留原会话和输入区。右栏开合状态属于页面，独立于单次请求。关闭回放恢复原会话，重新提交会释放回放控制器。

两种导出在[浏览器端保存](../apps/client/src/experiment/save-experiment-file.ts)。脱敏摘要直接选择保存位置，私有回放须先在按钮旁确认。确认卡不锁定焦点，外部操作继续生效。取消不写入，保存失败不自动转为下载。浏览器未实现选择器时沿用文件下载。文件路径与句柄不传给服务端。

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
