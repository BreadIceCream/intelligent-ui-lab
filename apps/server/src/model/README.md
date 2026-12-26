# 模型流

`streamModel` 用官方 `openai` SDK 发起一次 Responses 流式请求。问题原文作为 `input`，组件和语法约束作为独立的 `instructions`。请求使用 `stream: true` 和 `store: false`。后者关闭通过 API 稍后取回该响应的保存功能，不会自动建立多轮上下文，也不等同于零数据保留。参见 [OpenAI 数据控制](https://developers.openai.com/api/docs/guides/your-data)。SDK 关闭自动重试、日志及 HTTP 重定向。上游收到的文本事件由现有编译链路处理。 [Responses 流式指南](https://developers.openai.com/api/docs/guides/streaming-responses)

## 离线模拟

本地 `#model` 页面提供固定场景。模拟模式使用占位密钥，通过 SDK 的 `fetch` 注入返回本地 SSE 数据。响应包含创建、消息内容、文本增量和相应终态，并在 UTF-8 字符内部切分数据。 [Node SDK 的 fetch 注入](https://github.com/openai/openai-node#customizing-the-fetch-client)

| 场景 | 模拟上游行为 |
| --- | --- |
| `temperature` | 先发送滑块，约 3.2 秒后发送换算逻辑和结果 |
| `cart` | 过滤未选商品，用数组求和计算金额，点击按钮更新数量和文字强调状态 |
| `prose` | 分段发送带中文、表情和 `jsx` 围栏的 Markdown |
| `refusal` | 发送 Responses 拒答内容 |
| `interrupt` | 先发送滑块和半段派生声明，随后关闭流 |
| `invalid` | 先发送滑块，随后发送编译器会拒绝的组件 |

接口收到 `response.completed` 后才进入严格收尾编译。文本增量是唯一送入编译器的内容。拒答、模型失败、未完成、传输中断和取消都走安全错误分类，错误消息使用固定中文。

## 真实模式

真实模式对每个非空的 `response.output_text.delta` 先发送一条同回答的 `model.delta`，再编译该段。纯空白仍然保留。下游只收到 `delta` 字符串和协议头，不转发 SDK 事件对象、上游错误或请求配置。源文 UTF-8 累计限制为 64 KiB。跨过上限的分块不转发，编译器输出相应诊断。原文只在当前页面显示，预览中的操作不会修改原文。离线模拟及固定回放沿用原有消息。

服务默认使用离线模拟。真实请求需要客户端选择真实模式，且在项目根目录 `.env` 同时配置 `IUI_ENABLE_LIVE=1`、`OPENAI_API_KEY` 和 `OPENAI_MODEL`。文件模板为 [.env.example](../../../../.env.example)。仅在真实模式提交时从该文件读取配置，保存后下一次请求生效。缺失或无法读取时关闭真实请求。终端环境变量不会替代缺失配置。凭据只由服务进程读取，真实请求固定发送至 `https://api.openai.com/v1/responses`。

### 可选参数

以下参数默认为空，修改后下一次提交真实问题时生效。配置错误会在调用上游前返回提示。

| `.env` 字段 | 填入值 | 留空或省略 |
| --- | --- | --- |
| `OPENAI_MAX_OUTPUT_TOKENS` | 正整数，作为 `max_output_tokens` 发送 | 请求体省略该字段，由模型和 API 自身限制决定 |
| `OPENAI_TIMEOUT_MS` | 正整数毫秒，最大 2147483647，同时设置 SDK 和服务端总时限 | 不单独设置 SDK 超时，服务端保留 45 秒总时限 |

[输出预算](https://developers.openai.com/api/docs/guides/reasoning)包括可见内容和推理等消耗。设置过小可能在生成完整组件之前就中断。应用的源文和沙箱预算仍有效。

运行 `pnpm test apps/server/src/model/provider.test.ts` 可检验 SDK 请求、Responses 分帧、终态和取消。自动化测试通过本地传输替身验证真实配置分支。实际模型测试另见[评测记录](../../../../docs/model-evaluation.md)。
