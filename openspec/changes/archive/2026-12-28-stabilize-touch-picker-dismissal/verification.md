# 验收记录

## 复现与原因

- 上一轮的真实模型原文和误定位脚本保留在本机 foundations-v14-01。业务脚本按卡片定位失败后改按实际输入行核对，仍能复现菜单重开。03、05 两份触屏 trace 显示同一个输入框先收起再展开，换序前后都可能发生。
- Base UI 1.10.0 在触屏按下输入框时会延迟打开浮层。输入框已展开时再次按下，库中仍会安排一次打开，随后发生的外部收起早于这个动作。两种选择器共享处理，仅在已展开时跳过重复打开，保留原生聚焦、移动光标和编辑。未改上游依赖、Shared、模型指令和业务规则。

## 结果

- `pnpm test packages/components/src/advanced-controls.test.tsx` 新增的 4 个用例在旧实现上均失败，旧 9 项通过。修复后 13/13 通过，覆盖外部收起、Escape、选中值、检索、不产生额外事件与重新打开。
- `pnpm typecheck`、`pnpm build` 与 `pnpm test packages/components packages/renderer-react apps/client/src/model --maxWorkers=2 --testTimeout=20000` 通过，14 个文件共 344 项。文档链接与 56 项组件目录核对通过。
- `pnpm test:e2e tests/e2e/touch-picker-dismissal.spec.ts` 的两个用例在旧实现都复现，关闭后推进时钟 200 ms 又展开。修复后各重复 3 次全部通过。两项加入选择器和基础组件组合回归后 17/17 通过。证据目录 touch-picker-red-01、touch-picker-fixed-repeat-01、touch-picker-regression-01。
- 复用 v14 的 CART 原始回答，在 Chromium 模拟 375px 触屏多选丝带与小花，只点一次外部，交换顺序后等待 250 ms 列表仍关闭。海盐 7 元、青柠 3 元、总额 10 元，直接重置恢复 0 元、3 元。桌面用方向键打开、Escape 收起并保留焦点。证据目录 touch-picker-v14-fixed-01 和 touch-picker-v14-keyboard-01。本轮没有新模型请求，未验证实体移动设备。
