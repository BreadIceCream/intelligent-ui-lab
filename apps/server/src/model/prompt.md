# 模型输出指令

`buildInstructions(protocol)` 根据显式协议生成中文版 v8 指令，传给 Responses 请求的 `instructions`。问题原样放在 `input`。三组共享组件目录、默认值和计算语义，按协议分别编码外层说明与固定示例。\n\nv8 描述标准同步 JavaScript、局部执行生命周期、可访问的全局入口与 UI 契约。可用的原型方法随引擎提供。模型不能访问模块、宿主或动态执行入口。

v7 通过共享目录将展示标签、占位文字、图片替代文字标为可绑定。资源标识、链接地址、事件权限仍由原有契约约束。

v6 从编译器导入数据方法与标量转换能力，复用同一份运行时内建操作清单。参数与 const 共用浅层绑定规则。回调受词法作用域约束。新增数据能力需同步核对引擎实际支持、权限测试和模型说明。

组件顺序取自 `componentTypes`，属性约束、枚举、默认值、动态绑定和受控事件取自 `componentMetadata`。指令将事件字段说明编排为 JSX 源文中的 setter 和回调，并要求 `Value` 提供 `value`。 [共享契约](../../../../packages/protocol/src/component-metadata.ts) [指令实现](prompt.ts)

A 组混合 Markdown、`js live` 执行块和独立起行的 JSX。C 和 B 组在块外层标明内容类型，不在脚本块内写围栏，md 块永不执行。通用示例先声明预览状态并渲染复选框，再用纯函数计算显示文字，按钮通过 setter 回调重置状态。 [解析语法](../../../../packages/parser/README.md) [编译限制](../../../../packages/compiler/README.md)

v3 新增日期、条件显示、图形、横向浏览、公式和用户主动操作。模型仍只能提交声明式节点和受限计算。Link 使用固定 HTTPS 地址，CopyButton 只能由用户主动复制。见[组合示例](../../../../fixtures/evaluation.md)。

v5 补充浅层解构和金额展示建议。v4 补充动态集合绑定规则，并用同一滑块演示包含状态值的图表数组与通过 `map` 派生的表格行。

调整注册组件时同步更新共享契约和组件样本。改动模型可见契约或示例时递增指令版本。示例只展示通用交互，留出题及答案独立保存。

在工作区根目录运行 `pnpm exec vitest run apps/server/src/model/prompt.test.ts`，可检查 39 类组件覆盖、实际示例编译、默认值、普通围栏及配置隔离。
