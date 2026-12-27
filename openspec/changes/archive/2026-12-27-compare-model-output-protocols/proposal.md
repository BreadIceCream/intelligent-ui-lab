# Proposal

## Why

实验台第 75 行的普通围栏吞掉后面的计算声明，14 处引用随之失效。按验收标准第 3–6 节，比较外层分块能否减少此类错误，同时保留自定义属性和提前交互。

## What Changes

- 模型实验增加 C 自定义工具与文法、A 原有混合文本、B 严格 JSON 三组，优先试 C。**BREAKING** 所有模型请求必须显式指定协议。页面默认 C，A 仅是主动选择的对照。
- 三组共用内容项、组件契约、Babel 和现有客户端。文法只限制内容边界，模型仍书写 JavaScript 和 JSX。
- 引入 Babel 遍历和代码生成，逐步迁移表达式翻译，保留旧路径作离线对照。
- 离线验收后固定模型、问题与目录做真实对照，保留原文、时序、用量、程序、交互证据和失败归因。范围不含自动修复、增量快照替换或提升脚本权限。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 增加协议选择、受限请求、分段接收与可复核的对照实验。
- `server-compilation` 增加显式类型内容块和等价编译，保留旧语法与权限边界。
- `component-metadata` 对齐按钮与复制按钮的可选图标。两份实际输出都指定了复制图标，原契约仅允许普通按钮显式选图标。
- `ui-tree-rendering` 统一组件数值的显示精度，非整数默认四舍五入保留两位。

## Impact

涉及 Shared 的模型请求、Server SDK 适配和模拟、解析编译包、Client 模型页、测试与文档。维持 ProgramSnapshot v1、隔离引擎和组件注册表。
