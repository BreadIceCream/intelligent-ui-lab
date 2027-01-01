# Proposal

## Why

上一阶段的渲染入口只提交编号，客户端仍需遍历静态模板、回填字段和插入列表。目标是让 JavaScript 自己决定界面形状与内容，直接生成可以跨隔离边界的组件描述。

## What Changes

- **BREAKING** 发布第二版程序，移除模板、属性映射、分段执行和旧程序回放兼容。三种输入协议不变。
- 编译期保留源码位置、组件和绑定审计。脚本与 JSX 编译成整条回答的渲染函数，动态分支与固定内容使用同一种节点描述。
- Runtime 只执行、检查、协调与提交，更新导入、样例、评测和修复链路。

## Capabilities

### Modified Capabilities

- server-compilation 生成独立可执行的整条回答。
- client-runtime 接收受控组件数据并拒绝旧程序。

## Impact

涉及 Shared、Compiler、Runtime、两端、固定样例与测试。旧数据不自动迁移。无需新增对模型或宿主的权限。
