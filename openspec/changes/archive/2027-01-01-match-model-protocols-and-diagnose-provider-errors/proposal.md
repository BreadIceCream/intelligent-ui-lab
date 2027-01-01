# Proposal

## Why

元数据查询成功只能验证模型信息读取权限。DeepSeek 官方 Responses 接口限制自定义工具名称，默认 C 协议的 render_ui 会被拒绝，而现有通用报错使用户无法定位失败阶段。

## What Changes

- 在前后端共享服务能力约束，明确显示可选协议，在发送前拦截已知不兼容的组合。
- 按安全的 HTTP 状态和 SDK 分类解释请求失败，提供可操作的界面提示和恢复问题入口。
- 保留用户选择、现有沙箱和显式调用边界，不静默重试或跨厂商转发。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- model-source 的上游能力适配、连通提示和生成失败反馈。

## Impact

涉及 Shared、Client、Server 与模型接入验收。不引入 Chat Completions 协议，不改变离线场景。
