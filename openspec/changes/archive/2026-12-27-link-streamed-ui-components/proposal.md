# Proposal

## Why

原生程序复验中 GROUP 生成了正确的数据处理逻辑，却将汇总和空态写成同一块内三个并列组件，单根校验导致整段视图被暂缓。CAFE 先输出视图后声明金额，PLAN 需要图标跟随状态。UI 协议应能自然表达一个或多个并列根。

## What Changes

允许显式 JSX 块中按顺序提供多个元素和无属性片段。只接收 JSX 元素、片段和空白，保留输入原文、坐标与权限。视图引用分离于声明顺序；枚举图标可由状态选择，继续校验注册表。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` B/C 显式 JSX 块的多根解析和流式身份，视图可以等待后续声明。
- `component-metadata` 支持本地图标枚举的动态选择。
- `model-source` 同步生成说明与真实记录离线核对。
- `ui-tree-rendering` QUOTE 原文明确要求两位精度，整数金额仍丢失末尾零。**BREAKING** 归一化 Value 时省略未指定的 precision，让展示层区分默认和显式位数。

## Impact

调整解析器、组件目录、视图绑定、模型说明和测试。保持原有 A 组 Markdown 边界、快照、组件类型和安全约束。
