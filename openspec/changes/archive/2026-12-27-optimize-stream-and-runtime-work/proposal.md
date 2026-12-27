# Proposal

## Why

三协议九份历史回答含 6,283 条模型增量和 74 个程序版本。完整帧便于回放，但重复传输和逐条刷新会占用带宽和主线程。按验收标准第 5 节同时验证等价性与改进幅度。

## What Changes

- 原始事件、字符和快照身份不变。按客户端协商启用 SSE 流式压缩，合并细碎写入，保留首段、关键帧、终态和背压。
- 客户端按帧刷新原文并减少关闭检查器时的处理，记录仍可逐增量回放。
- 测量 Worker 和动态视图热路径，减少已验证数据在同一信任边界内的重复工作，验证权限、预算和回滚等价。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `stream-replay` 保留顺序和低延迟的流式传输。
- `model-source` 可见原文与记录的刷新边界。
- `client-runtime` 等价的运行时数据处理与测量。

## Impact

Server SSE、Client 流接收与检查器、Runtime 和性能测试。保持消息结构、事件粒度和程序协议。
