# Intelligence UI Lab 架构设计

**自定义组件及其默认视觉样式由 Client 实现。** Shared 定义组件允许哪些属性、缺省行为和事件。Server 用这份契约指导模型生成内容，并校验、编译和分发程序。用户拖动滑块时，Client 直接更新本地状态并重新计算结果。

本项目以尽量完整复刻 Intelligent UI 能力、构建高可用的开源实现为目标。L3 Web 是当前里程碑。Phase 1 实现共享节点契约和 Web 端本地预览，Phase 2 通过[客户端运行时](../packages/runtime/README.md)回放完整程序快照。Phase 3 引入[语法解析](../packages/parser/README.md)和[服务端编译](../packages/compiler/README.md)。Phase 4 通过同源 HTTP 回放完整链路，Phase 5 接入官方 SDK，默认使用离线模拟。项目借鉴 [OpenAI 的公开设计](https://openai.com/index/how-we-built-intelligent-ui/)，自行选择共享契约、传输方式和执行策略。实现顺序见[开发流程](development-workflow.md)，通过条件见[验收标准](acceptance-criteria.md)。

## 1. 总体架构

模型根据问题决定是否需要控件，选择组件、内容、布局和计算逻辑。Server 和 Client 分别处理生成过程与用户操作。两端在构建时引用同一个 `packages/protocol`，运行时无需独立的 Shared 服务。

```mermaid
flowchart TB
    Contract["Shared · 组件、程序、事件与消息契约"]
    Model["LLM"]
    subgraph S["Server"]
        API["Chat API"] --> Prompt["Prompt Builder"]
        Parser["Streaming Parser"] --> Compiler["Validator / Compiler"]
        Compiler --> Stream["Stream Dispatcher"]
        Compiler --> Resources["Resource Manager"]
        Resources --> Stream
    end
    subgraph C["Client"]
        Receiver["Stream Receiver"] --> Runtime["受限 Runtime"]
        Runtime <--> State["每条回答的 State Store"]
        Runtime -->|"UI 树"| Renderer["React Renderer / Reconciler"]
        Renderer --> Views["组件库与设计系统"]
        Views -->|"用户事件"| Runtime
    end
    Prompt --> Model
    Model -->|"流式源文本"| Parser
    Stream -->|"程序快照与资源更新"| Receiver
    Contract -.-> Prompt
    Contract -.-> Compiler
    Contract -.-> Receiver
    Contract -.-> Renderer
```

实线表示运行时的数据流，虚线表示对契约的依赖。Phase 2 直接回放完整程序快照，Phase 4 再用固定源文本替换模型输出，从 Streaming Parser 开始贯通链路。

## 2. 职责与依赖

### 2.1 Server 负责生成、校验和编译

| 模块 | 输入与输出 |
| --- | --- |
| Chat API、LLM Provider | 接收问题，核对客户端创建的回答 ID，管理模型调用、取消与结束。模型凭据只保存在服务端 |
| Prompt Builder | 从共享契约提取组件说明、属性、缺省行为和事件签名，结合回答语法构造提示词 |
| Streaming Parser | 逐步解析 Markdown、JSX 和受限 JavaScript。暂存不完整的属性与逻辑，完整容器起始标签可临时闭合。保留原始输入供下一轮解析 |
| Validator、Compiler | 检查组件、属性、允许的操作与引用依赖，将就绪片段编译成受限程序。为同一回答内的状态声明和节点维护稳定标识 |
| Resource Manager | 在资源标签完整且请求获准后并行获取资源，按回答和资源标识返回结果，不阻塞后续正文 |
| Stream Dispatcher | 为有效程序分配递增版本，分发快照、资源更新、诊断和生命周期事件 |

[模型实验](../apps/server/src/model/README.md)与固定回放共用 Node HTTP 中间件。Client 指定问题、回答标识、来源和协议，模拟模式另带样本名称。缺少协议在 HTTP 边界拒绝。Server 按[共享契约构造指令](../apps/server/src/model/prompt.md)，调用官方 Node SDK。离线传输由进程内的 fetch 提供 Responses 事件，真实模式需项目根目录 `.env` 显式启用。服务端按请求读取配置，不把密钥注入客户端或进程环境。

默认 C 取指定工具的输入增量，B 取 JSON 文本增量。BlockDecoder 记住尚未读完的块、转义及原文位置，完整块直接成为 Markdown、脚本或 JSX 内容项。A 由混排解析器提供相同的内容项。三者共用 SourceCompiler 和共享元数据，外层协议不会改变组件权限。模型结束时检查尾部，拒答、缺终态、超时或编译错误保留已有控件。

Babel 负责解析、作用域与代码生成。ScriptScope 只连接 UI 状态、计算输出和动作写入。A、B、C 均使用同一条原生程序路径，旧表达式翻译器已移除。局部 JavaScript 运算交给客户端隔离引擎。

Server 可以检查 `value={c}` 中的引用是否存在。用户当前选定的 `c` 值由 Client 持有，Server 无需据此重编译。Server 不依赖 React、DOM 或主题样式。

### 2.2 Shared 维护两端共同理解的契约

| 契约 | 约定内容 | 使用方 |
| --- | --- | --- |
| 组件 | 名称、用途、属性类型、必填项、行为默认值、允许的语义样式及事件签名 | 提示词构造、编译校验、客户端校验与组件绑定 |
| 程序与 UI 树 | 状态初值、同步计算函数体、输出名、节点标识、属性映射与事件绑定，以及求值后的节点结构 | Compiler、Runtime、Renderer |
| 本地事件 | 事件标识、载荷类型与作用域 | 组件、事件分发器、Runtime |
| 传输消息 | 回答 ID、协议版本、程序版本、资源标识和消息类型 | Server 分发器、Client 接收器 |

[组件元数据](../packages/protocol/src/component-metadata.ts) 将组件用途、容器能力、字段、默认行为、动态绑定和事件提供给两端。Server 依此编排模型指令和编译控件，Client 注册表按类型映射 React 实现。默认与自定义预设均参加目录一致性检查。[组件参考](component-reference.md) 由目录生成。跨字段规则（例如滑块步长是否合法）仍由专用校验逻辑处理。

Shared 只放跨端定义、可序列化数据结构及平台无关的校验逻辑。Server 和 Client 均可依赖 Shared，Shared 不反向引入任何一端。组件契约描述可用能力，Client 的组件注册表将名称映射到真实视图。

### 2.3 Client 负责执行、状态和呈现

| 模块 | 职责 |
| --- | --- |
| Stream Receiver | 校验回答归属、协议版本和消息结构，过滤过期或重复的程序快照 |
| Runtime、Sandbox | TypeScript 控制器经 ExecutionEngine 接口将计算交给专用 Worker 内的 QuickJS WASM，验证结果后发布 UI 树 |
| State Store、Event Dispatcher | 按回答隔离状态与事件。将组件事件转换成类型明确的载荷，更新状态后重新求值 |
| Renderer、Reconciler | 把节点映射为已注册的组件，保持稳定的类型、父级位置和 key。首版复用 React 的协调能力，避免无关控件重新挂载 |
| Component Library | 实现具体视图、键盘与手势交互、可访问名称、焦点和禁用状态 |
| Design System | 统一处理颜色、间距、字体、主题、响应式布局和动效 |

Runtime 不依赖 DOM。只有 Renderer 和具体视图接触平台 UI。未来扩展到移动端时，平台渲染器可把同一 `Slider` 映射到 SwiftUI 或 Jetpack Compose 的原生控件。移动端实现不在本轮验收范围内。

## 3. 组件与默认样式

数值展示统一由 Client 处理。非整数默认四舍五入保留两位，整数默认不补零。显式设置 Value 的 precision 时，所有读数固定显示指定的 0 至 6 位小数。例子中 16.8 显示为 16.80，1.005 显示为 1.01。进度、控件和图表按原始数值计算。文本、表格字符串及复制内容保持原样。

以模型生成的滑块为例，省略的范围和布局参数有不同的归属。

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
| 滑块未指定范围时如何工作 | Shared 定义，Client 在求值和绑定时应用 | `min` 缺省为 0，`max` 缺省为 100，显式传值优先 |
| 如何校验值和事件 | Server 检查静态声明，Client 检查求值结果和事件载荷 | `value` 为数字，`onChange` 接收数字，具体回调留在 Runtime 内 |
| 允许哪些样式意图 | Shared 声明受支持的属性与枚举 | `padding="md"`、`gap="sm"`、`color="secondary"` |
| 显示多少像素、使用何种颜色 | Client 的设计系统和组件实现 | 将间距映射为设计令牌，按当前主题选择前景色与滑轨颜色 |

组件在零样式参数下也要可读、可操作。每种组件都有[可选语义属性](../fixtures/README.md#自定义属性)，模型不能传入任意 CSS、原始 HTML 或宿主回调。调整滑轨的默认颜色只改 Client。若新增属性或修改行为默认值，则评估旧程序的兼容性，同步共享契约、两端校验、提示词说明和回放用例。

以 `Slider` 为例，`props` 可增加 `size: "lg"`、`tone: "accent"`、`step: 4`。Shared 的 `validateTree` 核对属性类型、范围和步长对齐，保留通过校验的显式字段。`rendererRegistry` 将它们分别传给组件，Client 用尺寸令牌、强调色和原生 range 的步长呈现。输入事件仍交付数字，预览器仅修改 `value`，关联读数在下一次渲染时重算。错误候选保留在编辑器，预览继续使用上一次有效树。默认和自定义预设共用这条路径。

### 组件默认视觉规范

[逐图拆解与组件边界](visual-primitives.md) 记录了外观选择。[实验评估](../fixtures/evaluation.md) 由编译器生成固定快照，`#lab` 使用现有运行时加载。DatePicker 使用字符串 input。Show 控制子树显示，状态归回答所有。Link 仅接受静态 HTTPS，在独立标签页打开且显示目的主机。CopyButton 只在用户点击时写入文本。二者由 Client 提供受限动作，脚本无法取得宿主对象。GeoMap 使用随包的离线数据，Formula 只在客户端按需排版。

默认外观优先遵循 [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines#visual-design-guidelines)。细节参照指南推荐的 [Apps SDK UI 组件库](https://openai.github.io/apps-sdk-ui/)，在本地设计系统中映射相应令牌。公开组件库提供了可核查的参考值，ChatGPT 内部 Intelligent UI 的实现仍未公开。

| 维度 | 本项目采用的基准 | 官方依据 |
| --- | --- | --- |
| 字体与层级 | 继承系统无衬线字体，代码使用系统等宽字体。默认字号下正文 16/24、小号正文 14/20、辅助文字 12/18、主标题 24/28，分别表示字号和行高。标题用 600，控件用 500，正文用 400 | [字体与语义令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-semantic.css) |
| 颜色 | 浅色正文与次要文字用 `#0d0d0d`、`#5d5d5d`，深色用 `#fff`、`#afafaf`。表面与分隔线由主题决定，键盘导航使用系统蓝等可见焦点提示。点击或触摸时，Client 在文档根节点标记交互来源，统一关闭焦点外圈，覆盖同一文档的浮层。编辑文本不改变该标记，Tab 导航恢复键盘提示。普通文字与实际背景的对比度至少为 4.5:1 | [基础色阶](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-primitive.css)与[无障碍指南](https://developers.openai.com/plugins/concepts/ui-guidelines#accessibility) |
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

目录、检查器的宽度、配料分组列距和换行阈值由本项目按实际内容确定。预览区只承载回答本身，编辑与事件诊断归属外层工具。验证时同时检查单项与组合在浅深色、窄屏和放大文字下的实际呈现。新增组件先复用共享令牌，确需偏离时在变更设计中记录原因。

### Phase 1 的组件组合

在预览器中，基础组件与组合示例使用同一注册表。容器只决定如何排列子项，控件只报告用户输入，具体换算参数由样本提供。详见[组件选型调研与目录](component-inventory.md)。

| 类别 | 组件 | 独立验收重点 |
| --- | --- | --- |
| 布局与结构 | `Box`、`Row`、`Grid`、`Card`、`Disclosure`、`List`、`Divider` | 顺序、嵌套、间距、列数、展开与收起 |
| 内容与媒体 | `Heading`、`Text`、`Markdown`、`CodeBlock`、`Image`、`Icon`、`Avatar`、`Badge` | 文本层次、替代文字、资源白名单与安全呈现 |
| 数据 | `Value`、`Progress`、`Table`、`BarChart`、`LineChart` | 数字格式、单位、引用、范围和数据对应关系 |
| 输入与操作 | `Slider`、`Stepper`、`Button`、`Input`、`Textarea`、`Checkbox`、`Switch`、`RadioGroup`、`SegmentedControl`、`Select` | 可访问名称、键盘、禁用、载荷和用户可见结果 |

例如松饼食谱中，一个 `Row` 包含食材名和用量。`Value` 通过 `source` 引用份数滑块，每份面粉的 `scale` 为 50。用户选 6 份时，宿主将份数写回树，渲染器读取最新输入，按 `输入 × scale + offset` 得到 300，视图再格式化成“300 克”。同一机制使用倍率 1.8 和偏移量 32 就能将摄氏度换算为华氏度。

当前数值契约只接受常量或同树的滑块、步进器引用。校验拒绝悬空引用、类型不符的节点和非有限结果。每次从原始系数重新计算，显示精度不影响下一次操作。此能力不负责解释模型程序或保留跨版本状态。

图片节点仅接受已注册的本地资源，组件库将标识映射到随应用打包的插图，远程资源仍留到后续阶段。Select 的打开状态、候选项和弹层定位属于视图层。只有确认不同选项后才向宿主报告新值，键盘浏览时保留原有值。

## 4. 从源文本到用户操作

[固定源文](../fixtures/source.ts)按回答传给 `SourceCompiler`。普通段落成为 Markdown。`js live` 代码块完整闭合后才参与计算，普通代码块原样展示。组件直接用 JSX 组合。Babel 将 JavaScript 和 JSX 解析为语法树，编译器对照共享字段和事件生成模板、目标和隔离执行的函数体。完整容器可先以空节点出现。Server 只做静态检查和代码生成，客户端仍用最新输入求值。流式前缀的末行可能未完成，结束时必须再检查一次。诊断携带阶段和行号，调用方可替换修正后的源文，旧界面继续接受操作。

本地 Server 用 SSE 下发完整程序快照。**程序快照保存声明与计算逻辑，Client 在求值时读取当前状态，得到用于渲染的 UI 树。** 两者分开后，即使每次收到完整程序，也能复用已挂载的控件。

```mermaid
sequenceDiagram
    actor U as 用户
    participant C as Client
    participant S as Server
    participant M as LLM
    U->>C: 请求温度转换器
    C->>S: 提交问题
    S->>M: 问题和组件使用说明
    M-->>S: 标题与部分状态声明
    S-->>C: V1 展示标题
    M-->>S: 完整状态声明和滑块
    S-->>C: V2 滑块绑定状态 s1
    C->>C: 首次初始化为 20°C
    U->>C: 拖动到 30°C
    C->>C: 本地事件更新 s1
    M-->>S: 换算逻辑与容器起始标签
    S-->>C: V3 补充计算和容器
    M-->>S: 结果文本与结束标签
    S-->>C: V4 补充结果节点
    C->>C: 复用 s1 和滑块节点，计算 86°F
    C-->>U: 首次显示结果 86°F
```

V1 至 V4 对应[温度转换器验收场景](acceptance-criteria.md#2-核心端到端用例温度转换器)的逻辑阶段，实际消息可合并。V2 的程序声明初始值 20 并绑定状态 `s1`。用户操作后，同一滑块在 Client 内求值得到如下节点。

```json
{
  "type": "Slider",
  "id": "n2",
  "props": {
    "min": 0,
    "max": 100,
    "label": "摄氏温度",
    "value": 30,
    "disabled": false,
    "onChange": "e1"
  }
}
```

Renderer 将 `n2` 作为稳定的组件 key，并把数字事件交给当前回答的 `e1` 处理器。Runtime 按 `(answerId, stateId)` 查找已有状态。程序版本号只决定更新顺序，不能用作组件 key 或状态键，否则每次更新都可能重置滑块。普通拖动不发起网络请求或模型调用。

事件可携带 `action`，其中 `writes` 列出允许更新的状态。控制器先验证输入，再将状态副本和输入载荷交给已有执行引擎。回调产生的修改以一次操作提交，任一字段或最终树不合法则整次回滚。详见[编译与执行边界](../packages/compiler/README.md)。

## 5. 版本、安全与恢复

### 数据计算边界

视图绑定与 JavaScript 顺序分别处理。显式 JSX 块支持多个根节点，按原文预留身份。流式接收时，依赖后置声明的视图暂缓发布；到达新声明后重新绑定，使用当前交互值。正常的 JavaScript 词法作用域、暂时性死区和调用顺序仍交给引擎。预置图标可以随表达式变化，实际名称必须经过注册目录校验，不能动态接入任意资源。

Server 通过 [Babel 的作用域分析](../packages/compiler/src/native-policy.ts) 核对自由变量、状态声明、事件写入权限与语法预算。普通 JavaScript 保留原有结构，由生成器序列化。编译器只为 useState、输入事件和导出值接入专用接口。[共享能力入口](../packages/protocol/src/native-globals.ts) 供服务端与客体使用。标准数据方法由引擎解析。

以订单汇总为例。模型声明最低金额状态，代码用 Map 分组和 Set 去重，局部数组可以直接 sort。JSX 的 Table.rows 绑定字符串矩阵。用户移动滑块后，客户端将最新状态副本传入新的 QuickJS 上下文，验证求值结果后提交表格。计算内的集合随上下文释放。模型不能直接获得 DOM、宿主网络或持久化句柄。

已知缺失声明和相关依赖可在编译期隔离。普通 JavaScript 的类型错误和调用错误由引擎判断。客户端拒绝失败的候选事务，继续展示已提交的版本。没有上一版时，不能保证部分脚本仍能显示。参见[设计取舍](native-runtime.md)。

### 模型修复与提交

展示字段由 Shared 指定是否接受绑定。标签、占位文字和图片替代文字可随状态变化，事件身份与链接地址保持固定。客户端先校验完整程序和模板，求值并检查所有输出，再从模板生成当前结果树。若 `Show.when` 严格等于 `false`，结果树保留条件节点，子节点不加入当前视图或事件查找。条件恢复后使用最新数据重建并校验子树。隐藏不能绕过权限、输出类型或预算检查，也不会使脚本惰性求值。

真实回答的主生成和局部修复共享一条 SSE 连接。Server 的 [RepairCoordinator](../apps/server/src/model/repair/coordinator.ts) 在已确认块边界后异步启动修复，每条回答的批次数上限由 IUI_REPAIR_MAX_REQUESTS 配置，任一时刻只允许一批在途。按原始区间去重，候选数量按本批报告，修复记录跨批累计。主生成可以继续发出增量，修复也可在主流停顿时发布。两路只在更新编译状态和写 SSE 时排队。主流结束后等候修复完成，取消时终止两路。

[RepairSession](../apps/server/src/model/repair/session.ts) 对照最新已编译前缀重新检查目标；模型只能给出候选值。Babel 校验原表达式结构和变量，Server 从原文构造新版本，校验已有节点、绑定、写权限及状态。修复记录用原始 UTF-16 坐标，主生成的原始文本不会改变。客户端用当前输入试算，成功才提交新版本和记录。修复动作不回传用户操作。

开发与预览共用 Node HTTP 处理器。`POST /api/replay` 仅接收回答 ID、固定场景、切分方式，`POST /api/resume` 只接收回答 ID。每个 SSE 事件以空行收尾，data 是带 `schemaVersion: 1`、`answerId`、`type` 的 JSON。[Shared 消息校验](../packages/protocol/src/stream.ts)要求外层和内层归属一致，嵌套快照通过原有校验。Client 串行应用，取消时放弃未提交候选，保留本地交互。

| 消息或异常 | 处理原则 |
| --- | --- |
| `answer.start` | 为回答建立独立的状态、事件和资源作用域。区分协议格式 `schemaVersion` 与回答内的程序序号 `version` |
| `model.delta` | 仅真实模式。将 `delta` 文本原样附加到该回答的只读原文，保持空白和不完整片段。累计不超过 64 KiB UTF-8，不进入消息日志、程序或存储。真正的求值和渲染继续使用独立的已校验快照 |
| `answer.paused` | 固定源暂停推进，客户端可继续交互，显式续传后 Server 才编译下一段 |
| `program.snapshot` | 仅接受兼容且更新的版本。先校验并试算，成功后一起提交程序、事件绑定与 UI。提交前若用户已修改状态，按最新状态重新求值 |
| `resource.update` | 按回答和资源 ID 匹配仍有效的占位。忽略已失效资源，避免迟到结果覆盖其他节点 |
| `diagnostic`、编译失败或运行异常 | 保留最后一个有效版本与用户状态。局部错误附 `recoverable` 和可用的 1 基行列，模型实验页可跳转原文。一般性错误不猜测缺失代码 |
| `answer.complete`、`answer.error` 或取消 | 结束生成时保留本地交互。失败或中断时标记状态，丢弃残缺片段。回答销毁时再释放状态、事件和资源 |

### 客户端执行边界

TypeScript 控制器持有每条回答的程序、状态、绑定和最后有效树。ExecutionEngine 接收计算文本、结构化状态副本、允许的输出名和从绑定字段推导的集合类型。替换引擎需复用状态、类型和版本测试。动态子树沿用 React 协调，根据模板位置与稳定键定位实例。见[动态视图与结构化状态](dynamic-views.md)。普通组件扩展不增加脚本权限。

例如图表传入 `values={[64, rate]}`，Babel 负责解析整个数组。项目编译器识别纯字面量和需要求值的表达式。后者由 ScriptScope 检查变量、纯函数、数组方法及调用权限，按组件元数据建立目标。模板占位只用于静态校验，消费者不应直接渲染。运行时根据已校验目标推导所需类型，QuickJS 只允许已声明输出返回稠密的有限数值数组、字符串数组或字符串矩阵。Worker 与宿主仍校验字段和类型，结果总共不超过 64 KiB。注入真实值后再校验整个 UI 树。一旦数值或表格形状不合法，状态和界面都不提交。

模型流启用局部恢复模式。先按原始结构预留节点和事件标识，依照 Shared 白名单修复静态视觉属性，原文始终保留。解析器隔离已闭合的损坏代码块（A 仅限可执行围栏），编译器按声明跟踪未解析的值和传递依赖。无法安全计算的声明及引用它们的组件暂不发布，独立内容继续生成。局部 JSX 错误按元素偏移裁剪，每次使用新草案，单次最多隔离 16 个元素、64 个脚本问题。诊断只传公开原因和位置。

有可用界面但仍有局部故障时，终态为 `answer.error` 且 `partial: true`。无内容、未闭合结构、资源超限、传输中断和整树运行错误不算局部成功。严格编译入口仍拒绝非法输入。

1. 控制器核对回答、版本、输入规模、静态树和绑定，在候选状态上试算。
2. Worker 内的 QuickJS WASM 使用独立上下文运行同步 JavaScript。局部函数和数组可用于计算。程序没有 DOM、存储、网络和模块加载能力。Worker 负责将工作移出主线程并提供终止途径，宿主和 Worker 自身均不直接执行程序源码。
3. 引擎限制内存、栈和运行时间。宿主限制消息与结果，检查请求标识和状态修订号，重新校验输出树，再一次提交。超时或异常保留旧树，必要时丢弃执行端并按需重建，禁止失败时退回宿主执行。
4. React 复用现有按节点标识协调的渲染器。只有重置回答才更换实例，同一回答内版本推进不重挂载根。已提交版本接收有类型事件后重新计算。

各阶段用模拟输入核对实际副作用及失败恢复。组件和 Markdown 路径仍约束资源地址。异步资源由后续受限接口处理。对应验证见 S01–S08。

## 6. 目标目录结构

按开发阶段创建以下目录。两个应用负责组装各自的模块，放在 `packages/` 下的模块仍按标注的运行端划分依赖。

```text
intelligence-ui-lab/
├── apps/
│   ├── server/src/
│   │   ├── api/                  # 回答生命周期
│   │   ├── llm/                  # 模型适配与流式输入
│   │   ├── prompt/               # 从共享契约构造组件说明
│   │   ├── streaming/            # 版本与消息分发
│   │   └── resources/            # 受限异步资源
│   └── client/src/
│       ├── chat/                 # 对话与回答容器
│       ├── playground/           # 固定样本回放
│       ├── inspector/            # 源文本、程序版本、状态和 UI 树
│       └── transport/            # 消息接收与路由
├── packages/
│   ├── protocol/                 # Shared
│   │   ├── components/           # 组件契约与行为默认值
│   │   ├── events/               # 事件签名和载荷
│   │   ├── messages/             # 传输消息与版本
│   │   └── types/                # 程序、节点与绑定类型
│   ├── parser/                   # Server，流式语法解析
│   ├── compiler/                 # Server，校验、稳定标识与编译
│   ├── runtime/                  # Client，控制器、引擎接口、QuickJS 与 Worker
│   ├── renderer-react/           # Client，组件注册、映射与协调
│   ├── reconciler/               # Client，可选，首版复用 React
│   ├── components/               # Client，具体组件实现
│   │   ├── Box/
│   │   ├── Text/
│   │   ├── Slider/
│   │   └── Button/
│   └── design-system/            # Client，默认视觉样式
│       ├── tokens/
│       ├── themes/
│       ├── typography/
│       └── styles/
├── fixtures/                     # 固定源文本、程序与回放输入
├── tests/                        # 契约、流式、运行时与端到端测试
├── openspec/                     # 项目配置、规格与变更
└── docs/                         # 架构、开发流程与验收标准
```
