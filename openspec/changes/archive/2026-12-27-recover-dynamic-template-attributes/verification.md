# 验收记录

## 原始缺陷

perf-dynamic-c 的 DYNORDER 首轮显示部分内容，未登记的 icon="plus" 触发本地修复，动态 map 内的 icon="arrow-up" 未被遍历。原始严格编译失败，保留记录，不把后续重放计入首次成功。修复前新增测试在三协议均只发现第一处属性（3 项失败），越权拒绝 3 项通过。

## 离线复验

- 仅进入容器的 JSX 子表达式，按 Babel 子节点规则在名单内组件上执行既有静态属性规则。不遍历事件与组件属性中的程序，不修改原文或缓存。新增测试 6/6，覆盖三协议、嵌套条件、转义偏移、事件执行与越权拒绝。没有修改既有测试。
- pnpm typecheck、pnpm build、pnpm test --maxWorkers=3 --testTimeout=20000 通过，72 个文件 1629 项。性能阶段全量 Playwright 133/133。本次服务端修复后重跑动态视图、模型流和修复相关 Playwright 43/43（test-results/linked-dynamic-e2e）。原始 9 份真实回答复编后仍有 198 个相同快照，最终树逐项一致。
- 向 RepairSession 输入首次记录的完整上游增量，不配置模型提供方。5 版快照，2 项 visual.omit。核对原文严格失败、有效源码严格通过且等于最终恢复快照。单独保存在 test-results/linked-dynamic-recovered。未修改首次报告、重编工具或验收脚本。
- 浏览器回放上述恢复结果，原文一致，9 项检查全过。输入彩色铅笔、追加直尺并编辑为 3 × 5、上移直尺、改为 4 × 5，再删除橡皮，最终两行 26 元。没有额外请求。

## 独立生成

完成离线恢复与浏览器验收后，用 gpt-6-luna 和 v10 CFG 指令另做一次采购单真实生成（final-view-recheck）。HTTP 200，首次严格编译成功，5 次快照均接受，无诊断、无修复。耗时 17659 ms，输入 4964、输出 2371 token。最后一份新回答浏览器复验同样通过，操作金额为 25、30、26 元，原文一致且无页面异常。

原始失败回答的修复面板逐条点击检查，第 16 行第 5 列及第 28 行第 11 列准确高亮原文图标，原文没有改写。见 test-results/linked-dynamic-recovered/repair-records-inspection.json 和 repair-records.png。
