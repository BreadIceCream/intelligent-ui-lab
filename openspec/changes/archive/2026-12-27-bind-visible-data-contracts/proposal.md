# Proposal

## Why

同题复验显示数据运算已能表达需求，展示层仍误拒合法状态变化。PLAN 的四个按钮标签不能随状态切换，OPS 搜索为空时，已隐藏图表的空数据导致输入回滚。

## What Changes

按字段语义绑定可见文案；只对当前激活的子树应用展示约束。保留模板、资源、程序和输出验证。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `component-metadata` 允许非结构性文案绑定。
- `client-runtime` 按 Show 的条件构造当前界面并校验。

## Impact

Shared 元数据、编译器、模型指令和运行时。使用相同的真实回答离线回放，无新模型费用。
