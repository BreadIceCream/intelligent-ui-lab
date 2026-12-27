# Proposal

## Why

按验收标准中组件、交互、流式和真实模型章节，补齐模型难以从现有组件组合出的行为。v11 的 G16R3 把分钟单位写入选项、数值字符串写入状态，导致选择器无效。区间与多选还需要可核验的数组事件。提供可组合的基础能力和独立样本，保持生成代码在隔离引擎执行。

## What Changes

- 补充 Stack、Spacer、ScrollArea、AspectRatio、NumberInput、RangeSlider、MultiSelect、Combobox、Tabs、Tooltip、Popover、Dialog、Spinner、Skeleton、Alert、AreaChart、ScatterChart。完善 Table 排序、Icon、Image 资源状态与文字语义颜色。
- 单选和多选同时支持字符串与独立的 label/value 选项。只对多选与双滑块增加明确的数组输入，控制器、动态视图、检查器与回放共用校验边界。
- 更新组件预览、三种协议的紧凑指令、组合样本与真实专项。现有图表、选择器和标量事件仍可用。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `component-metadata` 基础组件、展示值与提交值及字段样本。
- `client-runtime` 限制可写入数组事件与派生集合。
- `ui-tree-rendering` 可组合布局、输入、反馈、分层内容、图形和排序。
- `model-source` 可执行示例、单轮生成与回放。

## Impact

Shared 类型、字段与树校验，Compiler 属性绑定，QuickJS 与宿主复核，React 组件、渲染器、预览、检查器和回放，Server 提示词与离线/真实评测工具。引入按模块使用的 Base UI，采用现有设计系统。保留现有公开用法和一切历史测试证据。
