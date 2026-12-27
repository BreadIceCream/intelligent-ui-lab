# Proposal

## Why

原实验台曾因单个属性失去复制功能。局部裁剪后重编还会重排节点与事件标识。项目以尽量完整复刻 Intelligent UI 能力、构建高可用开源实现为目标，需要从可重复验收、故障隔离和追溯开始，覆盖验收标准第 3–6 节。

## What Changes

- 仅对明确允许的静态属性做确定性修复，严格校验入口保留原语义。
- 预留节点与事件身份，分离原文、修复记录和有效源码。本阶段不请求修复模型。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `component-metadata` 声明可恢复字段与安全别名。
- `server-compilation` 实施属性修复和身份分配。
- `model-source` 展示可定位的修复记录。

## Impact

涉及 Shared、编译器、模型流和前端对照页。高可用是持续验收目标，当前没有生产可用性承诺。
