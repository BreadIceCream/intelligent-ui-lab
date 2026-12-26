# Design

## Context

现有 validateTree 对每类 props 逐字段校验，rendererRegistry 显式绑定，组件在 Client 实现。现有单项根节点混有少量预设样式。新预览应能省略这些覆盖项，并保持相同内容可比较。沿用[架构约束](../../../../docs/architecture.md)和[开发流程](../../../../docs/development-workflow.md)。

## Goals / Non-Goals

**Goals:** 30 种组件接受有限、可发现、可独立验证的属性。在不传新字段时保留旧树的语义与实际默认外观。

**Non-Goals:** 不支持任意 CSS、脚本、外部资源、按业务名称分支或服务端求值。动态表达式留到后续阶段。

## Decisions

### 1. Shared 属性清单

新增字段均可省略。size 为 sm/md/lg，align 为 start/center/end，weight 为 normal/medium/semibold，radius 为 none/sm/md/lg，tone 在新增字段中为 neutral/accent，density 为 compact/regular，图标沿用注册表。旧 Badge.tone 与 Text.color 保持原枚举。省略时沿用现有 CSS 和协议行为。

| 类型 | 新字段 |
| --- | --- |
| Box、Card | align、radius、surface(default/subtle)、border(boolean) |
| Row | align、justify(start/center/end/between)、wrap(boolean) |
| Grid | columns(1–4 的整数) |
| Box、Card、Row、Grid | 原 padding、gap 扩展到 none/sm/md/lg |
| Text | size、weight、align |
| Heading | level(1/2/3 数字)、align。省略保留原 h2 和上下文排版 |
| Markdown | density |
| Divider | variant(solid/dashed)、weight(thin/thick) |
| List | density、marker(default/none) |
| Disclosure | variant(plain/card)、size |
| Image | radius、width(full/half/third) |
| Icon | size、color(primary/secondary) |
| Avatar | size、shape(circle/square) |
| Badge | size、variant(soft/outline) |
| CodeBlock | wrap(boolean)、size |
| Table | density、striped(boolean)、align |
| BarChart、LineChart | tone、showGrid(boolean) |
| Value | size、weight |
| Progress | size、tone |
| Button | size、variant(primary/secondary/ghost)、icon、fullWidth(boolean) |
| Slider | size、tone、step(有限正数，显式时 value 和 max 均从 min 按步长可达，兼容浮点误差) |
| Stepper、Checkbox、Switch、Input、Select、Textarea、RadioGroup、SegmentedControl | size |
| Textarea | rows(2–12 的整数) |
| RadioGroup | orientation(horizontal/vertical) |
| SegmentedControl | fullWidth(boolean) |

### 2. 由语义映射到可见结果

参考 [OpenAI UI 指南](https://developers.openai.com/plugins/concepts/ui-guidelines)和 [Apps SDK UI 语义令牌](https://github.com/openai/apps-sdk-ui/blob/main/src/styles/variables-semantic.css)。本表为实验项目的接口。采用系统字体、4px 间距基准、主题前景和底色、有限强调色、单色轮廓图标。尺寸调整保留焦点和触摸命中区。狭窄时网格列数是上限，标题仍受折叠层级约束。通过明确的组件 props 和局部样式映射，避免把未知字段扩散到 DOM。

### 3. 输入与状态

预览器选择一份根节点预设并载入编辑器，prepareTree 调用 Shared 校验，合法的 step 交给 Slider；移动时宿主更新当前节点的 value，Value 同步重算，事件 ID 和其他属性不变。错误只更新诊断，不挂载非法树。切换场景沿用现有重置会话行为。Server 本轮无代码，后续按同一清单描述和校验属性。

## Risks / Trade-offs

- 样式继承可能误伤相邻控件。用独立样本、嵌套和数值组合验证，保留此前的层级和菜单测试。
- 白名单扩大可能让旧反例变成合法输入。保留非法值测试，另测新增合法值和未声明字段。
- 主题、字号和设备影响视觉效果。用实际计算样式或几何差异逐项验收，并记录截图、交互和未覆盖范围。
