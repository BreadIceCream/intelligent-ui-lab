# Proposal

## Why

智能体评估台可以由现有容器和少量通用能力组合。当前缺少日历、分支图、比较读数和用户主动触发的操作，模型也难以用现有默认样式表达主次。按验收标准第 3、4 节补齐独立预览、真实联动与不可信输入校验。

## What Changes

- 在真实模式的问题框提供描述评估台布局和交互的可编辑提示词，支持 Tab 或点击填入，仍需显式提交。

- 真实模式对照流式模型原文与可交互的渲染结果，区分已收到的文本和通过编译的内容。

- 按实验台的输入、分析与反馈场景优化系统排版、轮廓图标、表单、无框表格及图表。保留现有调用方式。
- 增加 DatePicker、CopyButton、Link、Show、Carousel、Formula、DonutChart、Diagram、GeoMap。复用已有控件组成指标、清单、页签、图集和代码编辑示例。
- 只在用户激活后复制文字或打开明确展示目标的 HTTPS 链接。地图离线，公式只排版。排除多轮消息、任意脚本、通用代码执行、远程资源加载和业务模板。

## Capabilities

### New Capabilities

无独立业务能力。

### Modified Capabilities

- `model-source` 在同一条回答流中传输并安全展示编译前文本。

- `component-metadata` 统一目录、校验及生成说明覆盖扩展组件。
- `component-properties` 增加语义样式和按目录驱动的双预览。
- `ui-tree-rendering` 增加通用可视化、条件容器、日期、用户操作及组合验收。

## Impact

涉及 Shared 协议、Client 渲染与事件、组件与设计系统、Server 指令及编译测试、样本、文档和浏览器测试。真实模式增加 SSE 消息，两端同步发布。不增加模型或服务端网络调用。
