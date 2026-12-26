# Design

## Context

已有 SourceCompiler 和 Worker RuntimeController，浏览器尚未通过网络接收版本。采用同一 Node HTTP 中间件挂载到 Vite 开发与 preview，两种入口共享测试实现。

## Goals / Non-Goals

**Goals** 真实 SSE，操作时保留控件身份，复用协议和既有样式。
**Non-Goals** 云部署、自动重连、模型调用和新增业务组件。

## Decisions

- POST /api/replay 携带客户端新建的 answerId、scenario 和 mode，fetch 读取 text/event-stream 的 data JSON。相对 EventSource，便于 POST 和显式取消。POST /api/resume 仅传 answerId。暂停由服务端持有，断开释放。回放不收任意源码。
- 消息有 schemaVersion 1、answerId 和 type。answer.start、program.snapshot、answer.paused、diagnostic、answer.complete、answer.error。客户端逐条校验并等待提交，按会话隔离 AbortController，异常 EOF 保留旧树。控制消息不更新用户状态。
- temperature 在 V2 暂停，继续时可重放旧包。repair 再停在编译错误处，interrupt 断流，input 追加同级内容。用户操作经现有 Worker，运行时拒绝坏版本后可继续。无令牌、模型和外部依赖。
- 页面沿用系统字、浅深主题及原有控件。顶部选择样本和切分，中部回答优先，旁侧显示版本与消息，窄屏纵排。控件位置稳定，继续操作可用键盘完成。

## Risks / Trade-offs

逐字符重复编译适合短教学样本。暂停须有超时与断连释放，客户端不得无限缓存未完成帧。运行时提交有异步耗时，串行消费保持顺序。

## Migration Plan

新增 #stream，原组件库和 #runtime 继续可用。回退时移除新入口和 Vite 挂载。
