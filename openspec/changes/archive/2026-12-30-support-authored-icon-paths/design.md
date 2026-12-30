# Design

## Context

图标既有名称、大小、颜色、背景和可访问名称。直接插入模型生成的 SVG 文档会额外暴露资源、样式和宿主能力。标准 [SVG 路径 d](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/d) 支持多段、闭合、曲线和圆弧，足以让模型设计主题轮廓。

## Goals / Non-Goals

用户能在回答中看到未预置的矢量图案。保留本地图标和按钮行为。不增加额外的图标加载服务，也不开放任意 HTML、SVG 文档、滤镜、外部引用或脚本。

## Decisions

- 模型使用 `<Icon label="…" d="M…Z" />`。来源二选一，非空 label 仍必需。省略 viewBox 采用 24×24，fill 限 none 与 currentColor，描边沿用受控数值。多轮对话不在范围。
- Shared 使用 [svg-path-parser](https://github.com/hughsk/svg-path-parser) 的 PEG 语法解析几何。初选 svg-pathdata 的对照中，前导零被读为额外的线段，关闭命令后的无主数字也能通过。采用完整文法以避免自行维护数字和弧参数的分词。先限制字符数，再校验首命令、数值、指令数和绝对坐标。只允许有限、正尺寸的坐标系。路径和坐标系只接受静态数据，主题和尺寸仍可随状态变化。
- Server、运行时和导入走同一份校验。Client 自行创建 SVG 视图，以 currentColor 继承颜色。校验已通过的数据只进入明确的几何属性，组件不使用 HTML 注入、动态元素名或属性展开。
- 模型所见定义和示例由同一组件目录提供。测试同时验证按名称的兼容路径、SVG 正例和越界反例。

## Risks / Trade-offs

图标只提供单色路径，复杂多色插画不在该契约内。数量与数值上限限制渲染成本。对不合法内容保留原有隔离、诊断与最后有效状态。浏览器检查视觉效果与请求记录。
