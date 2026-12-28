# 回答服务

从项目根目录运行 `pnpm dev`，打开首页或 `#model` 生成模型回答，或打开 `#stream` 运行固定源回放。预览构建时，先运行 `pnpm build`，再运行 `pnpm --filter @iui/client exec vite preview`。开发与预览都通过 Vite 挂载同源 Node HTTP 中间件。参见[项目启动说明](../../README.md#快速开始)和[请求与执行链路](../../docs/architecture.md#4-从源文本到用户操作)。

## 模型入口

向 `/api/answer` 发送同源 `POST`，请求媒体类型为 `application/json`。有效请求建立 `200` SSE 流。下面的请求用固定源演示温度换算。

```json
{ "answerId": "demo-1", "mode": "mock", "protocol": "cfg", "scenario": "temperature", "question": "请帮我换算温度" }
```

真实模式省略 `scenario`，可用 `model` 选择已保存的模型。仅接受本机回环连接。

```json
{ "answerId": "demo-2", "mode": "live", "protocol": "cfg", "model": "example-model", "question": "请做一个摄氏度转华氏度的工具" }
```

`question` 最多 500 个 UTF-16 代码单元，须含非空白字符，服务端去掉首尾空白后再处理。请求必须指定 `protocol`。缺失、未知值及额外字段均返回 `400`。服务端限制模型范围，管理凭据并固定上游地址、工具和文法。模型页默认使用离线模拟和 C 组，其他协议可在提交前选择。

| 组别 | `protocol` | Responses 格式与编译输入 |
| --- | --- | --- |
| A | `legacy` | 普通文本增量，可混排 Markdown、独立 `js live` 执行围栏和 JSX |
| B | `json` | Structured Outputs 约束文本增量为仅含 `blocks` 的对象。数组非空，每项只有 `md`、`js` 或 `jsx` 一个键，值为非空字符串 |
| C | `cfg` | 强制一次 `render_ui` 自定义工具调用，使用 Lark CFG 约束原始工具输入。每块以 `@@md`、`@@js` 或 `@@jsx` 起行，非空正文后用 `@@end` 结束。各行由 LF 分隔，末尾也需要 LF，正文不含连续两个 `@` |

C 组校验工具名、条目、输入增量、完成输入和最终输出，直接编译工具输入。B 组收尾时校验唯一的输出文本消息。B、C 的单个 JSX 块可包含多个并列根，JS 和 JSX 在块闭合后才进入编译，Markdown 可以先展示已确认的正文。各协议的外层边界见[解析规则](../../packages/parser/README.md)。

### Responses 请求与指令

[模型适配器](src/model/provider.ts)通过官方 `openai` SDK 发起一次 Responses 流式请求。当前问题写入 `input`，所选协议、组件字段、权限约束与四组通用示例放在独立的 `instructions`。请求启用 `stream: true`，使用 `store: false`，关闭自动重试、SDK 日志和 HTTP 重定向。每轮请求仅使用当前问题，题号、验收预期和本地记录留在评测端。`store: false` 关闭通过 API 后续取回该响应的保存功能。数据留存范围见 [OpenAI 数据控制](https://developers.openai.com/api/docs/guides/your-data)。

[指令构造器](src/model/prompt.ts)默认发送紧凑的 **Intelligent UI 输出指令 v15**。组件目录从 Shared 的字段契约生成，`?` 标记可省略字段，`*` 标记可动态绑定字段。词典解释同名字段的含义，组件行决定允许使用哪些字段。`buildInstructions(protocol, 'expanded')` 可生成同版逐字段对照。

三组共用数组和记录状态、列表键与事件约束。长回答按区域分块，先提交就绪控件，同组布局保持完整。数值输入绑定状态，`Value` 展示读数，名称可用独立的 `Text`。选项可分开声明显示文字与字符串值，Tabs 的选项与面板一一对应。图标和图片使用预置资源。`Icon` 开启 `tile` 并省略 `color` 时使用主题强调色底板，浅色主题为蓝底白图。普通 Markdown 代码示例只参与展示。服务端编译模板、绑定和写权限，浏览器通过 QuickJS 求值并验证后提交。参见[组件字段契约](../../packages/protocol/src/component-metadata.ts)和[运行边界](../../docs/architecture.md#客户端执行边界)。

### 离线模拟

七个场景可在三种协议中运行。模拟模式通过 SDK 的 `fetch` 替身读取本地 SSE，使用占位密钥，包含 UTF-8 字符内部切分。服务端模拟总时限为 45 秒。浏览器可在后续片段到达前操作已经通过验证的控件。

| `scenario` | 行为 |
| --- | --- |
| `temperature` | 先显示摄氏度滑块，预留约 3.2 秒操作时间，再发布换算逻辑和华氏度结果 |
| `agent` | 分段显示智能体工作流、阶段操作与后续说明 |
| `cart` | 用数组计算选中商品的金额，允许调整数量并联动读数 |
| `prose` | 分段显示带中文、表情和代码围栏的 Markdown |
| `refusal` | 模拟上游拒答 |
| `interrupt` | 滑块就绪后在派生声明中间断开 |
| `invalid` | 隔离未知组件，保留滑块和合法换算结果，最终部分完成 |

## 模型配置

在左侧目录底部打开「设置」。[本机配置服务](src/model/config.ts)按当前系统用户和工作副本隔离。每次真实提交时读取最新设置，固定本次生成及修复配置。页面默认离线，不会因保存密钥而调用模型。

| 设置 | 规则 |
| --- | --- |
| API 密钥 | 全部模型共用一把密钥。密码框的固定圆点仅表示已保存。留空保留原值，输入新值可替换，点击「移除密钥」并保存后删除本机副本 |
| 模型 ID | 最多 64 个不重复的 ID，每个 1–128 个字符。首项作为默认模型。真实模式可切换，CLI 和未指定模型的请求使用首项。未知 ID 会在访问上游前被拒绝 |
| 最大输出 Token | 默认留空，省略 `max_output_tokens`。显式设置为正安全整数 |
| 请求超时 | 默认留空，省略 SDK 超时选项，服务端总时限为 120 秒。填写 1–2147483647 毫秒时同时设置两者 |

星号标记真实生成所需的密钥和至少一个模型 ID。可以先保存部分设置。自动修复的配置在弹窗内滚动查看，标题和保存按钮固定。

「测试连通」使用 [OpenAI SDK 的模型查询](https://developers.openai.com/api/reference/resources/models/methods/retrieve/)，请求 `GET /v1/models/{model}`。可测试未保存的模型和新密钥。每行独立检测，按钮原位显示结果。检测时仍可修改其他设置或保存，可同时查询其他模型，本机服务最多并行三次查询。修改模型 ID 或删除行会取消该行检测，修改密钥、保存、导入或关闭弹窗会取消在途检测。已过期的结果不会写回。只发一次元数据请求，12 秒超时，不跟随重定向、不发题目、不自动保存。密钥可能只获准生成而没有读取模型信息的权限。测试通过也不能保证配额或生成协议可用。

模型需支持流式 Responses。C 组还需自定义工具与 CFG，B 组需 Structured Outputs。真实回答发往 `https://api.openai.com/v1/responses`，请求携带密钥做认证。若上游拒绝协议，当前流报告错误，不自动回退。

### 存储与迁移

- 设置文件为 `intelligence-ui-lab/<工作副本标识>/model-settings.json`，标识取仓库规范路径 SHA-256 的前 24 位。移动或重新克隆后要单独配置。不会修改系统环境变量。使用同一云端项目的不同副本仍可能共用预算与速率限制。
- Windows 保存在 `%LOCALAPPDATA%` 下，[通过 DPAPI](src/model/dpapi.ts) 以当前用户身份加密密钥。macOS 使用 `~/Library/Application Support`，其他系统使用 `~/.config`。非 Windows 平台使用用户专属目录 0700、文件 0600，密钥在文件内为明文。保护好操作系统账户和备份。
- 尚未保存本机设置且根目录有旧 `.env` 时，点击「导入旧设置」立即导入并保存。服务端只在显式导入时读取旧文件内容，不沿用旧的真实模式总开关。旧文件可能仍含明文密钥，验证迁移后请妥善处理。日常配置只使用设置页。
- `POST /api/settings` 仅接受回环地址和本机同源页面的 JSON，最多 16 KiB。`action` 支持 `read`、`save`（`value` 为完整配置）、`import` 和 `test`（`model` 及可选新 `apiKey`）。保存时省略 `apiKey` 表示保留，`null` 表示删除。密钥永不回传，响应禁止缓存。参见[共享字段](../../packages/protocol/src/settings.ts)和[接口处理](src/model/settings-api.ts)。不要将此本机服务通过公网代理暴露。

## 局部修复

编译器可以确定的局部问题由本地处理，例如受支持的可选视觉属性修正和已闭合执行块内能唯一确定的末尾模板分隔符修正。可安全隔离的 JSX 子树或缺名依赖暂缓发布。无法证明裁剪安全时保留已有有效快照，继续接收原文，等待相关源文或合规候选满足完整校验。

「启用自动修复」默认关闭。开启后才显示下列参数，只有真实模式下符合条件的问题会追加模型请求。

| 字段 | 规则与默认值 |
| --- | --- |
| 修复模型 ID | 模型标识为 1 至 128 个字符，以字母或数字开头，后续可包含字母、数字、`.`、`_`、`:`、`-`。留空时使用主模型 |
| 最多修复请求 | 每条回答允许的额外请求数，须为正安全整数。留空时为 1，初始填写 3 |
| 每批修复目标 | 单次目标数，须为 1 至 3 的整数，留空时为 3 |
| 修复超时 | 单批可选时限，须为 1 至 2147483647 毫秒的整数。留空时省略该选项，整条回答的时限和取消仍适用 |
| 修复最大输出 Token | 单批可选输出预算，须为正安全整数。留空时省略 `max_output_tokens` |

已闭合的纯数值 `const` 缺末尾操作数、缺少静态必填 `label`，或闭合对象字段存在唯一缺失值引用时，可在生成中请求修复。对象字段候选只能从当前作用域可读的前置状态名中选择，简写展开时保留原键。一般缺名的纯数值表达式在主流结束后判定。请求携带本轮问题和有限的目标片段、可用名称、必要依赖与原因，完整回答、用户状态值和历史留在本机。返回严格 JSON，每个本批目标对应一个 `replacement`，值为 `null` 时放弃。修复请求关闭工具与重试。

同一原文区间只尝试一次，每条回答最多一批在途。主流可继续接收增量，收尾时等待在途修复。模型超时或上游故障会停止后续批次，放弃或拒绝候选时可继续处理其他合格目标。断开连接会取消主生成和修复。服务端对目标位置、权限、已有状态及绑定重新检查，在最新原文前缀上重编。客户端用当前用户输入试算后才提交新版本。

SSE 中 `repair.status` 先发 `pending`，随后报告 `candidate`、`failed`、`timeout` 或 `rejected`。候选发布时附同一版本的 `repair.records` 和 `program.snapshot`。记录以原始 UTF-16 区间定位，后续快照携带累计记录。批次用量可随 `repair.status` 返回，耗时单位为毫秒。检查器保留本轮原文，已应用修复可与有效源码对照。

## HTTP 接口

除设置外的三个回答入口均使用 `POST` 与 `Content-Type: application/json`，请求体须为有效 UTF-8 JSON。浏览器发送的 `Origin` 须与请求同源。`answerId` 为客户端生成的 1 至 64 个字符，可使用英文字母、数字、下划线及连字符。

| 路径 | 请求体 | 成功响应 |
| --- | --- | --- |
| `/api/answer` | `answerId`、`mode`、`protocol`、`question`，模拟模式还需要 `scenario`，真实模式可指定 `model` | `200` SSE |
| `/api/replay` | `{ "answerId": "replay-1", "scenario": "temperature", "mode": "byte" }` | `200` SSE |
| `/api/resume` | `{ "answerId": "replay-1" }` | `204`，原回放连接继续发送 |

| 状态码 | 条件 |
| --- | --- |
| `400` | JSON、字段或标识无效 |
| `403` | 跨源请求或从非本机连接提交真实模式 |
| `404` | 继续请求找不到对应回放会话 |
| `405` | 方法不是 `POST`，响应提供 `Allow: POST` |
| `408` | 读取请求体超过 5 秒 |
| `409` | 回答标识已在使用，或回放尚未暂停 |
| `413` | `/api/answer` 请求体超过 4096 字节，回放和继续请求超过 1024 字节 |
| `415` | 请求媒体类型不是 `application/json` |
| `503` | 同时读取 32 个请求体，或生成与回放共用的 16 个活动会话已满 |
| `500` | SSE 建立前发生其他服务端错误 |

### SSE 消息

响应媒体类型为 `text/event-stream; charset=utf-8`，消息以 `data: <JSON>\n\n` 分帧。每条 JSON 包含 `schemaVersion`、`answerId` 和 `type`。`answer.start` 开始一轮，`program.snapshot` 发送完整的版本化程序，`answer.paused` 只用于固定源回放。

- `model.delta` 只在真实模式发送，保留上游原文，包括空白、JSON 转义、工具输入标记及被隔离的 JSX。原文累计上限为 64 KiB UTF-8，跨过上限的分块不转发并触发输入诊断。
- `markdown.delta` 用于 CFG 和 JSON 的真实及模拟回答，携带已确定属于 Markdown 的 `delta` 和块内 `offset`。每块从 0 开始，偏移按 UTF-16 计，客户端校验累计 UTF-8 大小。临时正文由正式快照接替，取消或断流时清除。导出的回放记录收录正式流消息和本地操作。
- `diagnostic` 携带 `stage`、`line` 和固定中文原因，可附 `column`。行列从 1 开始，列按 UTF-16 计。`recoverable: true` 表示流可继续。同一批原文可产生多条诊断和一份程序快照。
- `answer.complete` 表示上游完成、源文通过收尾编译且有可显示内容。拒答、上游失败、超时及不可恢复的编译错误以 `answer.error` 结束。上游完成且收尾后仍有可用内容，但局部问题未解时，以带 `partial: true` 的 `answer.error` 标记部分完成。关闭连接会释放会话。
- 真实模式终态可附 `usage`，两个计数分别为 `inputTokens` 和 `outputTokens`。仅在上游提供一对有效的非负安全整数时附带，保留零值。该字段只统计主生成请求。

普通流按 `Accept-Encoding` 协商 gzip，并返回 `Vary: Accept-Encoding`。首条原文增量、正文预览、程序、修复、诊断和终态立即刷新。其余相邻原文增量在 8 毫秒或约 8 KiB 的窗口内合批，保留各帧与原始顺序。慢客户端触发背压，断开连接时释放压缩流及待写数据。

## 固定源回放

`/api/replay` 的 `mode` 可为 `unit`（按阶段）、`character`（单字符）、`random`（固定种子的随机块）或 `byte`（逐 UTF-8 字节解码）。四种切分方式发布同一阶段的最后一份快照，暂停点和发布版本一致。`byte` 采用普通传输，遇到非 ASCII 字符时在 UTF-8 字符内部拆开 SSE 帧。暂停时可操作已有控件，`/api/resume` 会继续原连接。暂停超过 120 秒时发送 `answer.error` 并关闭流。

| `scenario` | 暂停与继续 |
| --- | --- |
| `temperature` | V2 滑块就绪后暂停，继续时重发 V2 和 V1，再发送换算逻辑 V3 与结果 V4 |
| `input` | V2 输入框就绪后暂停，继续时追加同级说明 |
| `repair` | V2 滑块就绪后暂停，继续时发送编译诊断并再次暂停，再发送客户端拒绝的除零候选 V3 与修复后的 V4 |
| `interrupt` | V2 滑块就绪后暂停，继续时送入半个派生声明并断流 |

## 本机验证

在项目根目录运行 `pnpm test apps/server`，以本机 HTTP 与 SDK 传输替身验证请求形状、协议、原文、取消与修复。运行 `pnpm test apps/server/src/model/prompt.test.ts fixtures/prompt-execution.test.ts` 可对照紧凑与展开目录的字段定义，并在 QuickJS 中运行四组指令示例。指令体积见[本机测量命令](../../tests/live/README.md#离线性能对照)，真实用量按 API 回执统计。

排查真实结果时保留同一轮的首次记录，以保存的原文复核外层协议、增量编译和可用快照，再核对浏览器中的读数与用户操作。未完成流按留存前缀复核。线上终态、实际用量与首次可交互时间以原采集有记录的字段为准。参见[独立离线复核](../../tests/live/README.md#独立离线复核)。
