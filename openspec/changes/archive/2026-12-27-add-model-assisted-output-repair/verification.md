# 验收记录

## 离线

- pnpm typecheck、pnpm build 通过。pnpm test --maxWorkers=3 初轮 3 项未通过，其中两项在测试期间仍有修改，另一个 PlayGround 步进器交互超时。代码稳定后完整重跑 58 文件，1363/1363 通过。收紧模型记录顺序检查后，模型页 25/25 通过，再次类型检查及构建通过。
- 两路独立暂停验证修复先到、主流先到。三种协议覆盖原始坐标、补回声明和 label。增加早发请求在收尾时遇到其他缺失名称的回归，不能被挤出复核。权限、无重试、局部拒绝、取消和超时均有离线用例。
- 浏览器定向 4/4。扩展并发回归 36/38，两个超时涉及的两份测试单并发复跑 4/4。收紧记录顺序后单并发复核 repair-inspector 及 model-repair 6/6，通过桌面和窄屏的输入、焦点、继续生成、失败和取消。记录保存在 test-results/repair-final，扩展回归保留首轮与复跑证据。
- node tests/live/repair.mjs --offline repair-offline-02 通过。主输入固定，一次模拟 SDK 请求恢复两处，客户端隔离执行按最新状态计算。

## 真实修复专项

离线通过后运行 node tests/live/repair.mjs --live repair-actual-01。固定 CFG 主输入由脚本提供，仅将局部修复交给 gpt-6-luna，1 次请求，4040 ms，输入 382 token，输出 74 token。模型返回 celsius * 1.8 + 32 和“湿度”。运行时第 98 ms 调为 30，第 101 ms 已提交后文；第 4123 ms 补回显示值 86，第 4125 ms 调为 35 得到 95。完整证据在本机 test-results/repair-actual-01/repair.ndjson，不含请求头，未入库。

只验证这份合成故障的真实修复结果，未测真实主生成遇错频率、模型在更复杂业务的语义正确率或生产可用性。网页默认关闭额外调用，未改变本机配置。
