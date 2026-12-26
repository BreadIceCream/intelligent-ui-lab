# Proposal

## Why

Phase 1 需要先回答一个可以独立验证的问题：给定一棵手写 UI 树，Web 客户端能否在没有 Server 和模型的情况下，用同一组组件正确呈现普通文字、温度转换器和食谱布局？固定输入可以让后续开发者单独复现契约、布局和控件绑定问题。

## What Changes

- 约定一份可序列化的 UI 树契约，涵盖节点身份、父子关系、属性、行为默认值、语义样式和事件签名。
- 提供本地预览入口。用同一套注册表分别预览每个基础组件，并组合成可直接使用的松饼食谱和温度换算器。在兼容已有 14 种节点的基础上，新增 Card、List、Disclosure、Image、Icon、Avatar、Badge、CodeBlock、Table、BarChart、LineChart、Switch、Textarea、RadioGroup、SegmentedControl 和 Stepper。增加可计算的出行预算示例。
- 统一 Select 触发器和展开选项的主题、选中标记、键盘导航及视口避让，保留原选项、字符串事件和禁用契约。
- 验证滑块省略范围时使用 0–100，显式值优先。控件把用户输入传给测试接收器，以便核对事件标识和载荷。
- 按 OpenAI 官方 UI 指南和公开组件令牌统一默认样式。检查桌面与窄屏上的可读性、文字缩放、键盘操作，以及非法输入的诊断和隔离。
- 滑块变化后，Client 根据声明式数值绑定更新配料和温度。验收核对数值本身。任意程序执行、跨版本状态、流式编译与传输、真实模型调用仍留到后续阶段。

## Capabilities

### New Capabilities

- `ui-tree-rendering`: 根据声明式节点树呈现内容和通用控件，校验输入并向宿主交付类型明确的控件事件。

### Modified Capabilities

## Impact

- Shared 在 `packages/protocol` 提供平台无关的契约。Client 在 `packages/design-system`、`packages/components`、`packages/renderer-react` 和 `apps/client` 实现样式、组件、映射和预览。
- 扩展现有工作区中的预览入口、样本与测试。无既有接口或持久化数据需要迁移，Server 不在本次改动范围内。
- 按[开发流程](../../../../docs/development-workflow.md)验证[验收标准](../../../../docs/acceptance-criteria.md)中 F01、F02 的渲染部分和 F08 的本地组合交互，并覆盖 S03、S04 中与节点输入相关的防护。以上结果不代表完整流式、安全或 L3 验收通过。
