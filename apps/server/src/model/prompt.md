# 模型输出指令

`buildInstructions()` 返回中文版 v3 指令，传给 Responses 请求的 `instructions`。问题原样放在 `input`。指令由共享组件契约和固定通用示例生成，可离线使用。

组件顺序取自 `componentTypes`，属性约束、枚举、默认值、动态绑定和受控事件取自 `componentMetadata`。指令将事件字段说明编排为 JSX 源文中的 setter 和回调，并要求 `Value` 提供 `value`。 [共享契约](../../../../packages/protocol/src/component-metadata.ts) [指令实现](prompt.ts)

源文混合 Markdown、`js live` 执行块和独立起行的 JSX。普通 `js`、`jsx` 和历史 `iui` 围栏保留为 Markdown。通用示例先声明预览状态并渲染复选框，再用纯函数计算显示文字，按钮通过 setter 回调重置状态。 [解析语法](../../../../packages/parser/README.md) [编译限制](../../../../packages/compiler/README.md)

v3 新增日期、条件显示、图形、横向浏览、公式和用户主动操作。模型仍只能提交声明式节点和受限计算。Link 使用固定 HTTPS 地址，CopyButton 只能由用户主动复制。见[组合示例](../../../../fixtures/evaluation.md)。

调整注册组件时同步更新共享契约和组件样本。改动模型可见契约或示例时递增指令版本。示例只展示通用交互，留出题及答案独立保存。

在工作区根目录运行 `pnpm exec vitest run apps/server/src/model/prompt.test.ts`，可检查 39 类组件覆盖、实际示例编译、默认值、普通围栏及配置隔离。
