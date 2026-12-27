# Proposal

## Why

用户希望直接在回答中添加、编辑、删除和重排业务记录。当前固定模板与标量状态要求作者预先展开每一行，连空列表也需要提前猜测容量。对应验收标准中流式交互、状态连续性、隔离执行与模型生成章节。

## What Changes

- 扩展 useState 以存储有限的数组和记录，保留函数式更新与原子提交。
- 支持容器内的动态 JSX 表达式、嵌套列表、条件和逐行事件，按稳定 key 协调身份。
- **BREAKING** 提升程序、引擎及 Worker 的数据契约，重编静态样例。禁止执行任意网页、导入模块、跨回答持久化和传递函数。
- 先离线覆盖三协议与浏览器，再独立核对真实输出、运行与交互。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` 动态 JSX 编译与受限状态初值。
- `client-runtime` 结构化状态、按键事件和回滚。
- `ui-tree-rendering` 动态子树与身份。
- `model-source` 提示词和真实对照。

## Impact

涉及 Shared、Server 编译和模型指令、Client Worker 与运行时、现有 React 渲染和验收工具。复用 Babel、QuickJS 和组件注册表。
