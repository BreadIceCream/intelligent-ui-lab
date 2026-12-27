# Proposal

## Why

perf-dynamic-c 采购单的两个可选图标非法，只有静态按钮被修复，列表行消失。按局部降级与交互连续性验收，同一个展示属性在任何合法模板位置都应该遵循同一规则。

## What Changes

在动态子表达式内复用现有白名单和原文偏移，保持严格编译、资源和事件规则不变。不新增图标、不修改原始样本或放宽验收。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` 动态子模板的安全展示降级。

## Impact

仅 Server 编译器与新增测试。保留初次真实失败记录，另行复核。
