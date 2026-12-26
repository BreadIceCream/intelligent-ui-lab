# Proposal

## Why

固定回放已贯通客户端和服务端。下一步让用户输入问题，用官方 OpenAI SDK 读取增量回答，并在没有真实凭据时复现实验。

## What Changes

- 依据组件契约和语法生成版本化指令。提供默认离线的 SDK 传输模拟及显式启用的真实 Responses API 入口。
- 在同一页面支持选择离线样本或提交真实问题，复用编译、SSE、Worker 和渲染路径。明确区分来源。
- 验证 F01–F03、F05、F08、S03、S04、S07 的离线部分，准备留出题及脱敏复现流程。真实请求、质量基线、Token 对照与 90 次评测另行执行。

## Capabilities

### New Capabilities

- `model-source` 从用户问题构造受约束的模型请求，将 SDK 输出转为交互回答并处理异常终止。

### Modified Capabilities

## Impact

仅 Server 依赖官方 openai 包。新增模型请求和客户端入口，继续交付既有程序和消息。无凭据即可离线测试。
