# 回答服务

## 模型入口

同源 `POST /api/answer` 使用 JSON，响应复用下文的 SSE 消息。离线请求示例如下。

```json
{ "answerId": "demo-1", "mode": "mock", "scenario": "temperature", "question": "请帮我换算温度" }
```

`question` 不能为空，最多 500 个 UTF-16 代码单元。请求体上限 4096 字节。服务端在生成前校验输入并去掉问题首尾空白。真实模式使用 `mode` 为 `live` 的请求，省略 `scenario`，仅允许本机连接。客户端不能指定模型、凭据或服务地址。请求格式错误返回 HTTP 错误。流启动后的拒答、超时或编译失败以 `answer.error` 结束。编译错误仅返回阶段、行号和固定文案。断开连接会取消上游，模型请求默认总时限 45 秒，真实模式可通过 `.env` 的 `OPENAI_TIMEOUT_MS` 调整。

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

| 场景 | 暂停及继续后发生的变化 |
| --- | --- |
| `temperature` | V2 滑块就绪后暂停，继续时重发 V2 和 V1，再发送换算逻辑 V3 和结果 V4 |
| `input` | V2 输入框就绪后暂停，继续时追加同级说明 |
| `repair` | V2 滑块就绪后暂停，继续时发送编译诊断并再次暂停，再继续时发送运行时拒绝的除零候选 V3 和修复后的 V4 |
| `interrupt` | V2 滑块就绪后暂停，继续时送入半个派生声明并关闭流 |

请求字段、JSON 或标识无效时返回 `400`，跨源返回 `403`，找不到回放会话时返回 `404`，方法错误返回 `405`。重复的活动标识或在尚未暂停时继续返回 `409`。请求体上限为 1024 字节，超过返回 `413`，读取超过 5 秒返回 `408`。媒体类型不符返回 `415`。达到 32 个并发请求体或 16 个并发回放会话时，同类新请求返回 `503`。暂停超过 120 秒会发送 `answer.error` 并关闭流，取消或关闭连接会释放对应会话。

运行 `pnpm test apps/server/src/middleware.test.ts` 可在实际的本机 HTTP 连接上验证这些场景。
