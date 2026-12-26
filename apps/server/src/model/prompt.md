# 模型输出指令

`buildInstructions()` 返回版本化的中文指令，传给 Responses 请求的 `instructions`。问题原样放在 `input`。指令只读取组件契约和固定通用示例，可在离线环境生成。

组件顺序取自 `componentTypes`。组件属性清单由 `UINode` 逐项约束，枚举使用共享常量。生成时校验每种组件的最低限度属性，从归一化结果读取协议默认值，并用 `targetKind` 标记可绑定字段。`Value` 在源文统一使用 `value`，`Button` 的 `setTo` 是由编译器读取的源文属性。语义说明中的外观默认值来自组件渲染行为。 [共享契约](../../../../packages/protocol/src/types.ts) [指令实现](prompt.ts)

调整注册组件、属性、默认或绑定时，同步修改清单中的约束和用途，保持与编译器支持的源码一致。改动模型可见契约或示例时递增指令版本。示例只展示通用交互，留出题及答案独立保存。 [解析语法](../../../../packages/parser/README.md) [编译限制](../../../../packages/compiler/README.md)

在工作区根目录运行 `pnpm exec vitest run apps/server/src/model/prompt.test.ts`，可检查全组件覆盖、源文编译、默认值、普通围栏及配置隔离。
