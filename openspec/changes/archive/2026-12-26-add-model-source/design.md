# Design

## Context

已有 SourceCompiler、同源 Node 中间件、SSE 消息、受限 Worker 与 React 渲染器。固定回放由 Server 分阶段主动发送。模型路径需要从增量事件识别完成和异常。

## Goals / Non-Goals

**Goals** 本地运行不需要凭据，官方 SDK 真实解析模拟响应，未来可由服务端显式切换至真实 API。
**Non-Goals** 真实付费请求、质量结论、任意脚本和外部资源。

## Decisions

- 新增 #model。POST /api/answer 使用 answerId、question、mode，模拟模式还要求 scenario。客户端明确标记模拟样本由场景选择，问题原样作为 SDK input，不能把固定样本解释为模型对问题的理解。真实模式双重选择，Server 要求 IUI_ENABLE_LIVE=1、OPENAI_API_KEY、OPENAI_MODEL。地址固定，客户端无权配置。禁用 SDK 自动重试。
- Server 根据 Shared 清单构造覆盖全部组件的指令，说明必填、属性类型、默认行为、事件与绑定，测试清单与协议一致。提示词只包含通用教学示例，另备未见题。输出只能从 Markdown 与 iui 语法进入编译器。
- 用 [Node SDK 的 fetch 注入](https://github.com/openai/openai-node#customizing-the-fetch-client)提供本地 Response。模拟上游事件帧、UTF-8 字节切分和延迟，测试 SDK 序列化参数与反序列化。直接伪造程序会绕开这段验证。真实模式保留同一请求与消费逻辑。
- 按[事件指南](https://developers.openai.com/api/docs/guides/streaming-responses)只累计 output_text.delta，忽略重复全文，显式处理拒答、失败、未完成和中途断流。完成时严格 finish。控制时间、请求与源文预算，取消时中止上游。失败只发送有限分类及安全位置。客户端继续持有已提交状态。
- 保留模拟失败样本和手工脱敏复现指引，原始真实问题与输出默认不落盘。真实生成质量需单独测量。

## Risks / Trade-offs

模拟可证明协议和交互，无法预测模型能否学会语法。SDK 可能随版本调整，锁定依赖并用流事件测试回归。教学用本地服务仅供受信本机环境。

## Migration Plan

默认离线，现有两个回放入口不变。关闭真实模式并重启即可回到本地测试。
