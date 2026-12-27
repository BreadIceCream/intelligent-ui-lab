# Proposal

## Why

固定分栏和顶部表单挤占回答空间。真实采购与排期回答需要能直接操作，必要时再查看源码。截图中的 Value 使用 accent 被省略，说明展示意图与共享目录不一致。对应 F05、F09、F11 及组件外观验收。

## What Changes

- 将来源、场景或用例、协议和发送操作移入底部输入框。Enter 发送，Shift+Enter 换行，保护输入法和 Tab 补全。
- 只展示本次提交的用户消息和流式回答。右侧按需打开真实原文、有效源码和修复记录，不传历史。
- 对 Value 增加设计系统已有的强调色，保持异常枚举降级。
- 将重叠的组件、运行时和评测说明并入主文档，保留关键决策与版本证据，不删除测试结果。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 单轮会话布局与侧栏。
- `component-metadata` Value 的可选强调色。

## Impact

Shared 目录、Client、由元数据生成的指令和参考、界面验收与文档。复用现有流、编译和执行引擎，服务端接口不变。
