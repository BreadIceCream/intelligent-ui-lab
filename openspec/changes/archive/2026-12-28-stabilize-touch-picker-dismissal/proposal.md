# Proposal

## Why

v14 礼盒在触屏上重复点开已经展开的多选输入框，随后立即点空白收起，约 100 ms 后菜单自行重新展开，挡住换序或重置按钮。两个 trace 显示没有组件重挂。按组件交互、焦点和可用性验收要求修正客户端行为。

## What Changes

- 补一组触屏回归，覆盖搜索单选和多选的重复点按、快速收起与重新打开。
- 保持主动选择、键盘 Escape、光标、切换、禁用和外层浮层行为。
- 复用原浏览器记录验证实际礼盒的多选、换序和立即重置。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `ui-tree-rendering` 搜索选择器在触屏上的打开和关闭次序。

## Impact

仅涉及 Client 的搜索选择器和可重现的 UI 回归。Shared、模型指令、编译和运行时保持不变。无需重新请求模型。
