# Proposal

## Why

现有专项样本覆盖不同阶段，没有统一版本的 30 题三次独立生成基线。按验收标准第 6 节，用真实请求核对原始生成、修复、引擎、业务与提前操作，保留可复核证据。

## What Changes

- 固定题号、题干、适用动作、轮次、版本和配置，默认协议 CFG。严格限定每个槽位的一次独立主请求，保留首次失败。
- 在上游流结束前尝试首次实际交互，生成完成后按原始消息离线验证界面和功能。记录项目、模型和脚本错误，禁止用重跑成绩覆盖。
- 按条件统计原始合法率、运行及交互成功率、非必要组件、延迟与 Token。只将脱敏汇总提交到仓库。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 可重现的泛化评测。

## Impact

tests/live 的批次登记、SDK 采集、运行时审计、浏览器回放与报告，docs/model-evaluation.md。应用运行路径继续复用现有服务、Shared 验证和 QuickJS。
