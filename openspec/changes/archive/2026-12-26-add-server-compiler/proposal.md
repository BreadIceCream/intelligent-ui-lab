# Proposal

## Why

Phase 2 能回放写好的程序。Phase 3 要验证同一个温度换算器从逐步到达的源文本生成后，用户能否提前修改温度并在结果出现时直接看到 86°F。

## What Changes

- 先编译完整 Markdown 与受限 JSX、状态及派生表达式，再让分段输入复用相同校验和编译逻辑。
- 保留原始前缀，稳定分配节点和事件身份。截断、错误和修复均可在固定样本中复现。
- 用真实客户端引擎核对结果，测量 5 KB 编译耗时。范围覆盖 F01–F04、F07、F11、S04 的编译部分。网络传输和模型调用留给后续阶段。

## Capabilities

### New Capabilities

- `server-compilation` 将源文本的可用前缀编译成通过共享校验的完整程序。

### Modified Capabilities

## Impact

新增 Server 侧 `packages/parser`、`packages/compiler`、源码样本与离线测试。复用已有 `ProgramSnapshot` v1、组件契约和客户端执行路径。
