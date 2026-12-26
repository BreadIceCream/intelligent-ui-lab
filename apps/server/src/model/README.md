# 模型流

`streamModel` 用官方 `openai` SDK 发起一次 Responses 流式请求。问题原文作为 `input`，组件和语法约束作为独立的 `instructions`。请求使用 `stream: true`、`store: false` 和 4096 的输出 Token 上限。SDK 关闭自动重试、日志及 HTTP 重定向。上游收到的文本事件由现有编译链路处理。 [Responses 流式指南](https://developers.openai.com/api/docs/guides/streaming-responses)

## 离线模拟

本地 `#model` 页面提供固定场景。模拟模式使用占位密钥，通过 SDK 的 `fetch` 注入返回本地 SSE 数据。响应包含创建、消息内容、文本增量和相应终态，并在 UTF-8 字符内部切分数据。 [Node SDK 的 fetch 注入](https://github.com/openai/openai-node#customizing-the-fetch-client)

| 场景 | 模拟上游行为 |
| --- | --- |
| `temperature` | 先发送滑块，约 3.2 秒后发送换算逻辑和结果 |
| `prose` | 分段发送带中文、表情和 `jsx` 围栏的 Markdown |
| `refusal` | 发送 Responses 拒答内容 |
| `interrupt` | 先发送滑块和半段派生声明，随后关闭流 |
| `invalid` | 先发送滑块，随后发送编译器会拒绝的组件 |

接口收到 `response.completed` 后才进入严格收尾编译。文本增量是唯一送入编译器的内容。拒答、模型失败、未完成、传输中断和取消都走安全错误分类，错误消息使用固定中文。

## 真实模式

服务默认使用离线模拟。真实请求需要客户端选择真实模式，且服务进程同时配置 `IUI_ENABLE_LIVE=1`、`OPENAI_API_KEY` 和 `OPENAI_MODEL`。凭据只由服务进程读取，真实请求固定发送至 `https://api.openai.com/v1/responses`。

运行 `pnpm test apps/server/src/model/provider.test.ts` 可检验 SDK 请求、Responses 分帧、终态和取消。测试通过本地传输替身验证真实配置分支，真实模型调用及生成质量仍未验收。
