# Proposal

## Why

现有首次生成评测阻止二次请求，固定修复专项无法反映自然错误分布。要验证真实生成的局部故障能否恢复，并定位未覆盖的项目问题。

## What Changes

增加显式自然修复评测模式，用合成业务问题驱动正常真实生成。离线复用首轮记录，分开核对原文、隔离、模型请求、落地和交互。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 增加自然错误恢复专项的采集与验收口径。

## Impact

按用户追加要求同步调整 Server、Client、环境配置和测试。每条回答的额外请求次数由配置决定，不固定上限，保持生产提示、组件与默认首次生成对照不变。
