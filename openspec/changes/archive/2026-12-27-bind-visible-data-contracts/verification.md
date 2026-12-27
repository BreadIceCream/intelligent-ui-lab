# 验收记录

- 两项回归在修改前分别复现了动态按钮标签被拒和隐藏空图表造成整次回滚，修改后通过。非法可见标签和空图表仍回滚，隐藏控件事件被拒，资源地址与事件身份保持静态。共享组件参考已按元数据重新生成。
- pnpm typecheck、pnpm build、pnpm test --maxWorkers=3 均通过，63 文件 1467 项。git diff --check 通过。
- node tests/live/rebuild-view.mjs native-cfg-02 native-view-03 OPS PLAN LAB 逐片复用完整真实响应。三个样本分别保留 1287、2525、3033 个原始增量，重编后与严格编译一致，无局部诊断或新增费用。
- 浏览器离线回放 OPS 的无匹配搜索保留，空态显示且零行零件，清空恢复 4 行 30 件。PLAN 初始 6 天，场地调为 8 后 9 天；印刷最初禁用，完成设计后可以完成，撤销设计时印刷自动取消并再次禁用。LAB 核对清单 1/4、费用、图表、复制当前 110 项与 18.48、重置。三题浏览器原文与实际分段一致，无外网或页面错误。
- 本机证据 test-results/native-view-03/browser-replay/report.json 及逐题 trace。总结见 docs/natural-recovery-evaluation.md。此阶段用原文隔离验证项目改动，没有对新提示发起真实请求，也不计作模型修复成功。
