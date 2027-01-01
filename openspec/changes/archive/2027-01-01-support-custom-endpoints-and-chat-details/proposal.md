# Proposal

## Why

合并查阅记录使对话与时序难以对应，长问题和表格的阅读体验也需要改善。目前三个 SDK 入口固定使用官方地址，无法接入兼容服务。

## What Changes

- 压缩回答顶部信息，长文本在圆角内滚动，按回执逐批展开查阅。
- 在现有 Markdown 管线中使用成熟的 GFM 插件，保持安全渲染。
- 设置中增加可选接口根地址和自定义模型 ID，统一连通检查、生成、查阅及修复的配置，隔离不同地址的凭据。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- model-source 的对话呈现和本机模型配置。

## Impact

涉及 Shared、Client、Server 与验收标准第 2、3、4、6 节。只接入兼容 Responses API 的接口，不引入 Chat Completions 翻译层或多厂商账号管理。
