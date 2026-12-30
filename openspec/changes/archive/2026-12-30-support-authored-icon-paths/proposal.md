# Proposal

## Why

有限的注册表适合常见符号，无法覆盖每个主题。用户希望模型能描述从未注册过的图标，并使其和原有控件在同一回答中一致。该变化属于基础组件契约扩展，对应 F14 与资源边界、动态列表和图标验收。

## What Changes

- 现有 Icon 保留按名称取本地图形的路径，增加按标准 SVG 路径数据 d 绘制的选项，可设置 viewBox、描边粗细和单色填充。两种来源均要求 label，沿用 size、color 和 tile。
- 在 Shared 统一检查来源、路径语法、图形规模和数值，不把模型返回的 SVG 文档或 HTML 交给浏览器，不提供脚本、资源、样式和事件入口。
- 预置控件图标继续只接收登记的名称。提供可编辑示例、真实浏览器与三协议编译验证。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `component-metadata`：表达必需的图形来源二选一以及路径约束。
- `ui-tree-rendering`：在同一主题下内联绘制经校验的图形。

## Impact

涉及 Shared、Client、目录生成与读取约束、模型实验预览和安全测试。沿用现有组件和传输协议。现有按名称取图的内容不迁移，未登记名称仍然无效。不允许任意 XML 插入。
