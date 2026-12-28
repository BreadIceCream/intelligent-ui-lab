# 验收记录

- 用 `node --test tests/live/queue.test.mjs tests/live/evidence.test.mjs tests/live/generalization/audit.test.mjs tests/live/generalization/early.test.mjs tests/live/generalization/summary.test.mjs` 验证 38 项。两个并行进程争抢同一题时只允许一方成功，拒绝单独存在的 JSON 或 NDJSON，模拟发布失败时事件仍在。队列等待在途进程关闭。
- 旧版仅 JSON 被改写、HTTP 200 后断连继续采集下一题。证据分别在本机 evidence-red-9ebf8e7efe 和 evidence-transport-red-1487514ed。用相同本机假流重测，TEMP 主请求 1 次、用量缺失，两份文件均可读，FILTER 没有提交，退出码 1，记录在 evidence-transport-green-33a5ab67d。真实网络断连和操作系统原生崩溃不在此模拟结论内。
- 普通和自然错误采集的单文件冲突均退出 1，旧内容未变。执行 `node tests/live/run.mjs --offline capture-acceptance-1228-02-natural --protocol cfg --natural --workers 3 LABEL WINDOW PANELS`，三道固定局部错误样本均保留四个程序版本，未发生运行拒绝。使用硬链接的候选方案在 Windows 被拒，改用独占标志和同目录重命名后通过。若在独占与最终重命名之间强制杀进程，可能留下空标志文件，逐条日志仍在，不自动补发。
- 执行 `node tests/live/run.mjs --offline evidence-frozen-1228-01 --protocol cfg --baseline --workers 3 G01R1 G02R1 G25R1`，三个模拟槽位完成，调用数 0。再以 `--resume` 续跑，清单及六份证据校验值完全一致。本阶段无真实付费请求，未修改产品或题库。
