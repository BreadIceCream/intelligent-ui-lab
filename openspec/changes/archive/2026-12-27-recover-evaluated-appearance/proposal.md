# Proposal

## Why

已在三种输出协议、普通组件与列表内复现同一个问题。天数从 7 调到 6 时，一个仅在求值后非法的色调让整个交互回滚。需要让可确定恢复的外观错误不破坏计算，保留真正的数据错误的事务保护。对应验收标准第 2、3、4 节。

## What Changes

- 统一编译和运行时的可选外观规则，普通节点和动态节点在每轮求值后独立处理。
- 记录本轮外观恢复，失败写入显示脱敏提示并允许继续交互。只有无共享状态、事件与写入依赖的独立展示故障才允许局部隔离。
- 不改 JavaScript 语义、原始源码或 SDK 请求，不自动重试模型。Babel 保留表达式，QuickJS 继续求值。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `component-metadata` 同源的字面量与求值结果恢复规则。
- `client-runtime` 事务提交前的局部恢复、可见诊断与失败边界。

## Impact

Shared、Compiler、Runtime、React 渲染及模型页、自动化验证与架构文档。原有严格校验入口保留。
