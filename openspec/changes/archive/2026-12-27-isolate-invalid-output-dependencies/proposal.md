# Proposal

## Why

一个已闭合脚本中的错误可令后续独立控件停止发布。按验收标准第 3、4 节，将错误限制在无法安全计算的范围内。

## What Changes

- 在可确认的脚本或组件边界隔离语法损坏，跟踪声明依赖和阻塞项。
- 只发布可用内容，修正后基于最新用户状态重新试算。本阶段不调用修复模型。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` 隔离损坏块与声明的依赖闭包，保留严格入口。
- `model-source` 区分可隔离故障与全局失败。

## Impact

Parser、Compiler、流式回答及回归测试。沿用 Runtime 的版本和原子提交。
