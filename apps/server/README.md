# 回答服务

## 模型入口

同源 `POST /api/answer` 使用 JSON，响应复用下文的 SSE 消息。离线请求示例如下。

```json
{ "answerId": "demo-1", "mode": "mock", "protocol": "cfg", "scenario": "temperature", "question": "请帮我换算温度" }
```

模拟和真实模式都必须指定 `protocol`。缺失、未知值以及从客户端传入工具或文法都返回 HTTP 400，不调用模型。页面默认 `cfg`，另外两组须主动选择。三组的格式定义见 [formats.ts](src/model/formats.ts)。

| 组别 | protocol | 接收的模型输出 |
| --- | --- | --- |
| C | cfg | 唯一一次 render_ui 调用的原始输入，每个块用 @@md、@@js 或 @@jsx 起行，以 @@end 行结束 |
| A | legacy | Markdown、js live 围栏和独立 JSX |
| B | json | 仅含 blocks 的对象，数组元素为仅含 md、js 或 jsx 的字符串对象 |

C、B 每个 JSX 块可含一个或多个并列的顶层元素。两组对未闭合的 Markdown 只发送已确认的正文片段，JS 和 JSX 在闭块后才可编译，普通代码示例仅供阅读。外层错误用 `protocol` 阶段报告。模型页保留对应的真实输入原文，包含 JSON 转义或工具输入标记。

三组都支持数组和记录状态，以及静态容器内由列表或条件生成的子节点。列表根组件的 `key` 跟随记录，行内事件按键匹配当前记录。服务端编译视图和事件写权限，客户端的隔离引擎求值，验证后提交状态及视图。示例及语法说明见[模型指令](src/model/prompt.md)。

`question` 不能为空，最多 500 个 UTF-16 代码单元。请求体上限 4096 字节。服务端在生成前校验输入并去掉问题首尾空白。真实模式使用 `mode` 为 `live` 的请求，省略 `scenario`，仅允许本机连接。客户端不能指定模型、凭据或服务地址。请求格式错误返回 HTTP 错误。流启动后的拒答、超时或不可恢复的编译错误以 `answer.error` 结束。遇到可隔离的 JSX 错误时，服务端发送诊断并继续生成。断开连接会取消上游，真实模型请求默认总时限 120 秒，真实模式可通过 `.env` 的 `OPENAI_TIMEOUT_MS` 调整。

模型 `diagnostic` 携带 `stage`、`line` 和固定中文原因 `message`。可定位时附 `column`，行号和列号均从 1 开始，列按 UTF-16 代码单元计算。`recoverable: true` 表示该组件可隔离，本次流仍可继续。同一次源文追加可以产生多条诊断及一份快照。只有成功收到上游完成事件、源文通过收尾编译且仍有可显示内容时，模型流才会以带 `partial: true` 的 `answer.error` 标记部分完成。两个新标记及列号均可省略，兼容旧的消息格式。

真实模式的 `answer.complete` 和 `answer.error` 可附带 `usage`，其中 `inputTokens` 和 `outputTokens` 都是非负安全整数。两个计数都由上游返回且有效时才附带该对象，零值照常保留。模拟模式与固定源回放省略该字段。这里的计数只含主生成请求，每批修复的用量由 `repair.status` 单独报告。

参见[模型流与配置](src/model/README.md)。运行 `pnpm test apps/server` 可复现 SDK、模型增量和本地 HTTP 测试。

## 固定源回放

从项目根目录运行 `pnpm dev`，再打开页面的 `#stream`。预览构建时先运行 `pnpm build`，再运行 `pnpm --filter @iui/client exec vite preview`。两个入口都在页面同源挂载 Node HTTP 中间件。

## HTTP 接口

以下两个回放接口都使用 `POST` 和 `Content-Type: application/json`。`answerId` 由客户端生成，长度为 1–64 个字符，可使用字母、数字、下划线和连字符。

| 路径 | 请求体 | 成功响应 |
| --- | --- | --- |
| `/api/replay` | `{ "answerId": "replay-1", "scenario": "temperature", "mode": "byte" }` | `200` 与 `text/event-stream; charset=utf-8` |
| `/api/resume` | `{ "answerId": "replay-1" }` | `204`，原连接继续发送 |

`scenario` 可选 `temperature`、`input`、`repair`、`interrupt`。`mode` 可选 `unit`（按阶段）、`character`（单字符）、`random`（固定种子的随机块）、`byte`（逐 UTF-8 字节解码）。模式决定同一段源文如何输入编译器。服务端发布每个阶段最后的快照，使暂停点与发送的版本在四种模式下一致。`byte` 模式还会拆分 SSE 帧，含非 ASCII 字符时在一个 UTF-8 字符内部拆分。

SSE 消息使用 `data: <JSON>\n\n` 分帧，JSON 携带 `schemaVersion`、`answerId`、`type`。消息类型为 `answer.start`、`program.snapshot`、`answer.paused`、`diagnostic`、`answer.complete` 和 `answer.error`。暂停时客户端可继续操作已收到的控件。生成完成后由 `answer.complete` 标记，`interrupt` 则在半个源文声明处关闭流并保留最后一个有效快照。

C、B 的 `markdown.delta` 只带当前回答的正文增量 `delta` 和块内偏移 `offset`。偏移以已发送的 UTF-16 码元计，新块从 0 开始，客户端还会核对累计 UTF-8 预算。真实和模拟回答都可产生这类消息。检查器只把真实 `model.delta` 当作原文，临时文字不写入导出的回放。

当 `Accept-Encoding` 明确接受 `gzip` 时，服务端对 SSE 流启用流式 gzip，并返回 `Vary: Accept-Encoding`。`byte` 回放使用普通传输，仍在 UTF-8 字符内部断开帧。每次生成的第一条 `model.delta`、程序、修复、诊断和终态立即刷新。其余连续增量在 8 毫秒或约 8 KiB 内合批写出，各条 SSE 消息及原始顺序保持独立。慢客户端触发背压，断开连接会清除待写增量并释放压缩流。

| 场景 | 暂停及继续后发生的变化 |
| --- | --- |
| `temperature` | V2 滑块就绪后暂停，继续时重发 V2 和 V1，再发送换算逻辑 V3 和结果 V4 |
| `input` | V2 输入框就绪后暂停，继续时追加同级说明 |
| `repair` | V2 滑块就绪后暂停，继续时发送编译诊断并再次暂停，再继续时发送运行时拒绝的除零候选 V3 和修复后的 V4 |
| `interrupt` | V2 滑块就绪后暂停，继续时送入半个派生声明并关闭流 |

请求字段、JSON 或标识无效时返回 `400`，跨源返回 `403`，找不到回放会话时返回 `404`，方法错误返回 `405`。重复的活动标识或在尚未暂停时继续返回 `409`。请求体上限为 1024 字节，超过返回 `413`，读取超过 5 秒返回 `408`。媒体类型不符返回 `415`。达到 32 个并发请求体或 16 个并发回放会话时，同类新请求返回 `503`。暂停超过 120 秒会发送 `answer.error` 并关闭流，取消或关闭连接会释放对应会话。

运行 `pnpm test apps/server/src/middleware.test.ts` 可在实际的本机 HTTP 连接上验证这些场景。
