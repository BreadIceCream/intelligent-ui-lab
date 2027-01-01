# 回答服务

[Node HTTP 中间件](src/middleware.ts)提供模型回答、本机设置与固定源回放。开发和预览由 Vite 挂载同源接口。参见[项目启动说明](../../README.md#快速开始)和[请求与执行链路](../../docs/architecture.md#4-从源文本到用户操作)。

开发时，Vite 在下次 API 请求时加载变更后的服务端入口或工作区依赖。若出现“开发服务加载失败”，请检查终端报错并修正源文件后重试。静态构建预览需要重启才能采用新的服务端代码。

## 模型入口

向 `POST /api/answer` 发送以下 JSON，可离线生成温度换算回答。成功后以 SSE 返回。

```json
{ "answerId": "demo-1", "mode": "mock", "protocol": "cfg", "scenario": "temperature", "question": "请帮我换算温度" }
```

真实请求使用 `"mode": "live"` 并省略 `scenario`，需要从本机回环访问。可指定已保存的 `model`，有显式 `model` 时才可附加 `reasoningEffort`。问题须含非空白字符，原始长度最多 500 个 UTF-16 代码单元。服务端校验后移除首尾空白。请求必须指定 `protocol`，未知值或多余字段返回 `400`。

| 组别 | `protocol` | Responses 输出 |
| --- | --- | --- |
| A | `legacy` | 普通文本增量，混排 Markdown、执行围栏和 JSX |
| B | `json` | Structured Outputs，收尾校验唯一的最终输出文本 |
| C | `cfg` | 一次 `render_ui` 自定义工具调用，Lark CFG 约束原始工具输入，收尾核对增量和完整输入 |

模型页默认用离线模拟和 C 组。实际语法、样例和渐进边界见[解析器说明](../../packages/parser/README.md)。

### Responses 请求与指令

[模型适配器](src/model/provider.ts)使用官方 `openai` SDK，请求发往所选根地址下的 `/responses`，默认使用 `https://api.openai.com/v1`。首轮以当前问题为 `input`，`instructions` 由 [生成指令](src/model/prompt.ts)从 Shared 构建，提供能力索引、协议、权限规则和最小示例。示例只说明可行写法，模型自行选择命名、遍历方式与同步事件组织形式，支持对象方法、闭包与回调工厂。v20 指令说明事件执行阶段、预先计算的 JSX 列表和业务复制格式。动态列表的 key 属于节点身份，不占用组件属性。无法确认必填字段时可以选择其他组件或 Markdown。请求设置 `stream: true`、`store: false`，关闭 SDK 自动重试、日志和 HTTP 重定向。模型需支持流式 Responses 与所选输出协议。服务端按用户选定的协议提交，不按地址或模型名限制选项，也不自动换协议重发。使用官方服务时参见 [OpenAI 数据控制](https://developers.openai.com/api/docs/guides/your-data)。其他服务的留存与计费规则由各厂商决定。

模型每轮可直接提交正文，或调用只读的 [`get_component_docs`](src/model/discovery.ts)。参数为严格校验的 `targets` 数组，可混合[共享目录](../../packages/protocol/src/component-groups.ts)内的组件名与功能组。例如 `{"targets":["Slider","数值输入","Value"]}` 按顺序展开为 Slider、RangeSlider、Stepper、NumberInput、Value，并去除重复项。

- 新条目返回 `contracts` 和相关 `examples`，已读条目列入 `alreadyProvided`。契约标记 `?` 为可省略字段，`*` 为可动态绑定字段。
- 续轮只带本题、已核验的工具调用与结果以及必要的推理续传项。推理续传项留在服务端本轮内存。查完整个目录或查询无新增条目时，下一轮关闭查阅工具并要求提交正文。
- 每次查阅可产生一轮独立计费。请求超时、取消及配置见[模型配置](#模型配置)。离线测试可用 `buildInstructions(protocol)` 和 `buildInstructions(protocol, 'expanded')` 对照全量指令。

### 离线模拟

模拟使用本地 SDK 传输替身，有 45 秒总时限。七个场景均支持三种协议。`temperature` 在滑块就绪后留出约 3.2 秒操作时间。`agent` 展示阶段工作流，`cart` 展示集合计算，`prose` 展示 Markdown。异常场景包括 `refusal`（拒答）、`interrupt`（派生声明中途断流）与 `invalid`（隔离未知组件后部分完成）。见[模拟传输](src/model/mock.ts)。

## 模型配置

从侧栏底部打开「设置」，保存密钥和模型清单。真实提交时服务端读取最新设置并固定本轮主生成及修复参数。页面初始为离线模式。

| 设置 | 规则 |
| --- | --- |
| API 根地址 | 对应 `OPENAI_BASE_URL`，在设置中填写，不读取进程同名变量。使用 HTTPS，本机回环可用 HTTP。地址包含厂商要求的版本前缀，不含 `/responses`、用户名、密码、查询串或片段。留空恢复官方接口 |
| API 密钥 | 当前根地址下的模型共用一把密钥。固定圆点表示已保存。密码框留空时保留原密钥。输入新密钥后，试连立即使用新值，点击「保存设置」直接覆盖原密钥 |
| 模型 ID | 最多 64 个不重复的 ID，每个 1–128 个字符，支持 `vendor/model` 等带命名空间的 ID。第一个模型是默认值，未登记的 ID 在请求上游前拒绝 |
| 最大输出 Token | 正安全整数，分别适用于每次查阅和最终生成。留空省略 `max_output_tokens` |
| 请求超时 | 1–2147483647 毫秒，覆盖本轮查阅、生成和等待修复。留空表示项目省略总倒计时和主生成的 SDK `timeout` 参数，SDK 和网络仍有自己的限制 |

编辑根地址不会清空密钥。规范化后地址相同可直接使用。若主机、端口、协议或路径改变，首次试连或保存前需核对原地址与新地址，可取消、重新填写或继续使用。试连不写入设置。同一弹窗中确认后可直接保存，再改地址或密钥则重新判断。连通测试、主生成、组件查阅续轮和模型修复均使用选定服务。请仅配置可信服务，密钥会作为认证头发给它。仅支持 Chat Completions 的服务无法直接使用。

本机模型页从 HTTP 或流内错误中提取服务提供的结构化消息，按纯文本限长显示。遇到疑似密钥、请求回显、地址、堆栈或没有可用消息时使用本机提示。评测不启用这项详情。

「测试连通」按当前表单的根地址、密钥和所选行的模型 ID 读取 `GET {baseURL}/models/{model}`，12 秒超时，本机最多同时查询三次。它验证模型元数据读取权限，实际生成还取决于可用协议和账户配额。每行显示独立结果，编辑根地址、对应模型或密钥、保存或关闭设置时取消受影响的测试。见[设置接口实现](src/model/settings-api.ts)。

真实模式可在输入区的模型浮层调节主生成强度。修复强度在设置中独立选择。两处共用[五档取值](../../packages/protocol/src/reasoning.ts) `low`、`medium`、`high`、`xhigh`、`max`，对应低、中、高、超高、最高。页面两处均从 `high` 开始，已保存的修复档位继续生效，旧设置未指定时按 `high` 读取。查阅和后续回答沿用提交时的 `reasoning.effort`。实际支持范围由上游决定，拒绝时不会自动降档。离线请求不传档位，独立采集仍可对照省略值。明确拒绝修复强度时停止本轮剩余模型修复。

配置校验由 [Shared](../../packages/protocol/src/settings.ts) 统一提供。试连或保存失败时，设置 API 用 `field` 和 `error` 标出字段和原因。模型列表的 `index` 是提交列表中从零开始的位置，页面会映射回实际输入行。无法识别的请求会提示核对页面和服务版本。校验失败不会覆盖已保存的设置。

### 存储与迁移

- 本机配置在仓库之外，路径为 `intelligent-ui-lab/<工作副本标识>/model-settings.json`。标识由本机规范化的仓库路径计算，移动或重新克隆后需单独配置。Windows 在 `%LOCALAPPDATA%` 下用 [DPAPI](src/model/dpapi.ts)按用户保护密钥。macOS 位于 `~/Library/Application Support`，其他平台位于 `~/.config`。非 Windows 平台在用户私有目录与文件中以明文保存密钥，写入权限分别为 `0700` 和 `0600`。
- 只有尚无本机配置时，用户才可用「导入旧设置」显式读取并保存根目录的旧 `.env`。导入会一并校验 `OPENAI_BASE_URL`，若地址无效则不保存。旧文件需自行妥善保管。旧设置中独立的修复 ID 在已有主模型且清单有空位时可临时加入列表，其余情形暂停旧修复设置直至重新选择。读设置不改写文件。
- `POST /api/settings` 只接受本机回环同源页面的 JSON，最多 16 KiB。支持 `read`、`save`（`value` 为完整配置）、`import` 和 `test`（`model`、可选 `baseURL` 和新 `apiKey`）。保存到同一地址时省略 `apiKey` 表示保留，传 `null` 表示删除。跨地址沿用已存密钥时，`test` 和 `save` 须在请求顶层携带 `reuseKey`，包含 `from`、`to` 和读取设置时返回的 `keyRevision`（以 `revision` 传入）。服务端按当前凭据和规范化地址核对，不持久化确认。密钥更新或服务重启后需重新读取设置。响应禁止缓存，只返回公开字段。见[配置类型](../../packages/protocol/src/settings.ts)和[存储实现](src/model/settings-store.ts)。

## 局部修复

[编译器](../../packages/compiler/README.md#流式恢复)先做确定性修正与依赖隔离。其余完整、独立且权限可限定的目标可发给修复模型。服务端只在真实模式且启用「自动修复」时追加请求，默认关闭。

| 字段 | 规则与默认值 |
| --- | --- |
| 修复模型 ID | 从已登记模型中单选，设置页初始为首项。旧配置未指定时暂用本轮主模型 |
| 修复推理强度 | 仅适用于修复。保存的 `repairReasoningEffort` 要与 `repairModel` 一同设置 |
| 最多修复请求 | 正安全整数，初始为 3，留空为 1 |
| 每批修复目标 | 1–3，留空为 3 |
| 修复超时 | 单批 1–2147483647 毫秒。留空沿用总时限和取消信号 |
| 修复最大输出 Token | 正安全整数，留空时省略 `max_output_tokens` |

[请求构造](src/model/repair/provider.ts)只发送本轮问题、目标源码、诊断、必要的可见名字和获准的组件契约。当前用户输入状态、操作历史和完整语法树留在本地。整单元独立成批，源码最多 6000 个 UTF-16 代码单元，可携带获准新增状态的 `setup`，上限 1200 个代码单元。修复模型以严格 JSON 返回候选或放弃。补充声明和组件修改一起复核和应用。新事件按修复范围授予写入权限，不把局部新增状态开放给旧动作。读取名称拼错时允许在授权范围内选择声明或标量值，保留上下文中的其他源码。

[协调器](src/model/repair/coordinator.ts)在预检通过后计入调用额度，每条回答最多一批在途。单元首次遇到可纠正的静态校验错误时，可在同一预算内带诊断重试一次，优先处理未尝试的目标。[合并复核](src/model/repair/review.ts)在最新原文前缀上重编，按原始位置比较根因。过期、越权和新增故障的候选均被拒绝。发生跨块重复声明时停止发布新程序和正文预览，继续接收有界原文与用量，取消剩余修复。断开连接会取消主生成及修复。

- `repair.decision` 记录申请或复核的结果及原文位置。最多 128 条，同位置和原因去重。旧记录可能没有 `blocker`。
- `repair.status` 记录实际批次，从 `pending` 到 `candidate`、`failed`、`timeout` 或 `rejected`。候选快照附同版本的 `repair.records`。记录使用原始 UTF-16 区间，后续快照携带服务端当前分支中的累计修改。批次 `elapsedMs` 计上游请求，终态 `repairWaitMs` 只计主生成停止后仍在途的修复区间。用量分别统计，缺失时保持未知。
- `repair.baseline` 是收尾时可选的独立快照，仅含原文和本地修正。客户端只在先前候选遭拒且没有已生效修复时试算。采纳后保留独立内容，终态仍为部分完成。见[客户端复核](../../docs/architecture.md#5-恢复隔离与复核)。

## HTTP 接口

[中间件](src/middleware.ts)的回答入口均要求 `POST` 和 `Content-Type: application/json`，请求体为有效的 UTF-8 JSON。若发送 `Origin`，其值必须同源。客户端生成的 `answerId` 为 1–64 个英文字母、数字、下划线或连字符。

| 路径 | 请求体 | 成功响应 |
| --- | --- | --- |
| `/api/answer` | `answerId`、`mode`、`protocol`、`question`，模拟另需 `scenario`，真实可选 `model` 和 `reasoningEffort` | `200` SSE |
| `/api/replay` | `{ "answerId": "replay-1", "scenario": "temperature", "mode": "byte" }` | `200` SSE |
| `/api/resume` | `{ "answerId": "replay-1" }` | `204`，原回放连接继续发送 |

请求体上限分别为 4096、1024、1024 字节，超限为 `413`。读取超过 5 秒为 `408`，有 32 个请求正在读请求体或已有 16 个活动回答时拒绝新增会话（`503`）。重复的活动标识或未到暂停点时继续回放返回 `409`，继续不存在的会话返回 `404`。非法 JSON 或字段返回 `400`，跨源或非本机真实请求返回 `403`，错误方法和媒体类型分别返回 `405`（含 `Allow: POST`）和 `415`。流建立前的其他服务端错误返回 `500`。

### SSE 消息

响应为 `text/event-stream; charset=utf-8`，以 `data: <JSON>\n\n` 分帧。外层消息含 `schemaVersion: 1`、`answerId` 和 `type`。`program.snapshot` 与 `repair.baseline` 携带 `schemaVersion: 2` 的程序，客户端执行唯一的渲染函数取得整条回答的节点树。修复审核在服务端使用编译计划比较旧节点、初值、绑定与权限。完整字段见[流消息类型](../../packages/protocol/src/stream.ts)和[程序类型](../../packages/protocol/src/types.ts)。

| 消息 | 流中的用途 |
| --- | --- |
| `answer.start`、`program.snapshot`、`answer.paused` | 开始回答、发布递增版本的完整程序、暂停固定源回放 |
| `repair.baseline` | 收尾时提供原文分支编译出的独立程序，供客户端拒绝修复候选后继续使用 |
| `model.lookup.start`、`model.lookup` | 正文前反馈已确认的查阅动作和结果。结果含组件名、耗时和可用的用量信息。临时开始信号不写入回放 |
| `model.delta` | 仅真实模式，保留主回答源文及协议标记。累计最多 64 KiB UTF-8 |
| `markdown.delta` | B、C 的已确认 Markdown 增量。按块内 UTF-16 `offset` 接续，由正式快照接替，回放仅保留正式内容 |
| `diagnostic` | 编译阶段、根据来源类别生成的安全提示和从 1 开始的原文行列，`recoverable: true` 时可继续 |
| `answer.complete`、`answer.error` | 完成或失败。有可用内容且局部问题未解时可带 `partial: true`。真实模式末帧的可选 `usage` 只计最后一轮生成。失败时 `message` 是本机提示，可选的 `providerMessage` 只在本机模型页优先显示，不进入实验记录 |

[输出项校验](src/model/output-items.ts)排除 `commentary` 和推理内容。已确认的最终文本或 C 组工具输入直接交付。已有身份而阶段待定的文本在原文额度内暂存。结束时比对增量与完成全文，身份或内容冲突终止回答。修复响应也经阶段过滤，只接受合法的最终 JSON。

[SSE 传输](src/sse.ts)按客户端能力协商 gzip，逐字节回放除外。首条原文、正文预览、程序、修复、诊断和终态及时刷新，其余相邻原文增量按 8 毫秒或约 8 KiB 合批，保留各帧与顺序。

## 固定源回放

`/api/replay` 支持 `unit`（分阶段）、`character`（单字符）、`random`（固定随机种子）和 `byte`（在 UTF-8 字符内拆分传输）。它们在相同阶段发布同版快照。暂停期间可操作控件，由 `/api/resume` 继续原连接，120 秒后未恢复则报错并结束。

| `scenario` | 暂停与继续 |
| --- | --- |
| `temperature` | V2 滑块就绪后暂停。继续时重发 V2、V1，再发送 V3 换算逻辑和 V4 结果 |
| `input` | 输入框就绪后暂停，继续时追加同级说明 |
| `repair` | 滑块就绪和编译诊断后各暂停一次，再发应被拒绝的除零候选与修复快照 |
| `interrupt` | 滑块就绪后暂停，继续时发出半个派生声明并断流 |

## 本机验证

在项目根目录运行 `pnpm test apps/server`，通过本地 HTTP 与 SDK 传输替身验证协议、原文、取消和修复。运行 `pnpm test apps/server/src/model/prompt.test.ts fixtures/prompt-execution.test.ts` 对照指令字段，并在 QuickJS 中运行指令示例。用实际留存的原文、程序和交互复核真实回答，见[独立离线复核](../../tests/live/README.md#独立离线复核)。
