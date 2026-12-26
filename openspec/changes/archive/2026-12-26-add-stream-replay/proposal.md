# Proposal

## Why

固定程序和离线编译已能保留输入。需要让浏览器通过真实 HTTP 在计算逻辑尚未发送时操作控件，证明网络边界也能保留状态。

## What Changes

- 提供同源 SSE 回放、暂停续传与取消，支持四种切分。
- 新增流式页面，复用真实 Worker 和控件，展示状态、版本、错误和恢复。
- 浏览器核对 F04–F09、F11、S06–S08 及第 2 节。仅用固定源文，不访问模型或异步资源。

## Capabilities

### New Capabilities

- `stream-replay` 通过真实网络传递逐步编译的程序，在中断、迟到、错误后保留可用交互。

### Modified Capabilities

## Impact

Shared 新增消息封装。Server 复用编译器，Client 复用 v1 程序和运行时。Vite 开发与本地预览提供同源 API。
