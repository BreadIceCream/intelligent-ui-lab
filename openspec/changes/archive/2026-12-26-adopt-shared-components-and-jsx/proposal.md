# Proposal

## Why

Shared、Server 提示词和编译器分别维护组件知识，新增属性容易漏改。模型还要学习 state、derive 等私有写法，无法直接使用常见 JavaScript 函数、数组计算与事件回调。

## What Changes

- 先将 30 个组件的字段、用途、约束、默认值、可绑定属性和事件描述统一到 Shared，核对校验器、提示词、注册表和组件目录的一致性。
- **BREAKING** 模型源码改为 Markdown、显式可执行的 JavaScript 围栏和直接书写的 JSX。普通代码示例仍保持字面内容。迁移固定源文、错误样本和模型指令。
- 通过语法树分析支持状态、派生表达式、纯函数、数组计算、受控输入和按钮回调。保留 Worker 隔离与既有快照兼容性。
- 真实模型改为从仓库根目录 `.env` 读取开关、模型、密钥和可选的输出 Token 上限、请求超时，默认离线。提供占位模板，不提交实际配置。
- 以 F01–F09、F11、S01–S08 的相关场景核对真实交互及失败恢复。离线 SDK 测试不评价真实模型生成质量。

## Capabilities

### New Capabilities

- `component-metadata` 统一提供两端可用的组件元数据。

### Modified Capabilities

- `server-compilation` 更换源文格式，规定增量与拒绝行为。
- `client-runtime` 让经过检查的事件回调根据最新输入计算状态。
- `model-source` 用共享清单生成 JavaScript 和 JSX 指令，离线输出走同一编译路径。

## Impact

涉及 packages/protocol、parser、compiler、runtime、Server 模型与回放、固定样本和文档。Client 保留现有 React 组件与设计系统。范围为教学用同步子集，不包含完整 React、任意模块、异步资源或线上评测。
