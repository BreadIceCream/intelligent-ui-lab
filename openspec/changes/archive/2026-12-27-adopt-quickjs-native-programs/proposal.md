# Proposal

## Why

原有 QuickJS 之前仍运行一套手写表达式翻译和四类原型逐项分类。合法的局部循环、展开、排序、集合和复杂函数在得到执行机会前就被拒绝。目标是让本项目的维护重点回到流式答复、UI 组件、交互与状态。

## What Changes

- **BREAKING** 移除手写表达式后端、旧对照代码和按方法翻译表。保留 Babel 语法与边界分析，计算使用隔离环境中的 JavaScript 原生语义。
- 保留现有模型外层协议、组件注册、静态 JSX 模板、回答级状态和原子事件写入。保留编译和运行时诊断的区别。
- 统一模型能力说明及回归样本，验证此前被拒绝的 JavaScript、流式状态、权限、超限和真实同题验收。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` 聚焦模型协议和 UI 绑定，原生 JavaScript 保留词法结构。
- `client-runtime` 加固隔离环境中的程序执行与出口。
- `model-source` 使用新程序编写约定和实测验收。

## Impact

影响 Server、编译器、客户端隔离引擎、提示与测试。旧编译器内部 API 及生成文本不兼容；保留三种模型输入协议和公开交互体验。
