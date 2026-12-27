# Proposal

## Why

动态列表单行更新时主体计算、传输校验、整树重建和 React 渲染都有潜在重复开销。用户要求在行为一致的前提下全面优化性能。对应性能、状态连续与安全验收。

## What Changes

- 测量热路径的分段延迟，减少重复数据处理、程序生成和不必要的组件刷新。
- 用同样的真实原始流、浏览器操作和压力用例核实行为。维持完整校验、隔离、预算与错误语义。
- 不改变模型协议、提示词、组件能力及计费策略。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `client-runtime` 结构化数据传递与交互的等价优化。
- `ui-tree-rendering` 减少独立子树的重复渲染。
- `server-compilation` 复用不变的程序构建结果。

## Impact

涉及编译、运行、组件协调及测试。脚本仍在全新的隔离上下文中执行。
