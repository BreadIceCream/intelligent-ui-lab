# 真实生成基线

[题库](../../../docs/model-evaluation.md#真实评测题库)按轮次顺序生成 `G01R1` 至 `G30R3`。前 24 题需要交互，其中第 21 至 24 题为留出题。最后 6 题只需文字。用户输入只有题干，预期和操作计划仅供本地审计。本目录不读取浏览器历史或真实用户会话。

## 采集前

在项目根目录执行[开发流程中的离线检查](../../../docs/development-workflow.md#3-如何验证一条流式回答)，并用空闲的批次目录做演练。每次验收保留独立结果。离线演练用相同温度样本验证传输和采集，不能给原题打分。

```sh
node --test tests/live/generalization/summary.test.mjs tests/live/generalization/early.test.mjs tests/live/generalization/audit.test.mjs
node tests/live/run.mjs --offline generalization-smoke --protocol cfg --baseline G01R1 G25R1
```

## 真实请求

真实评测会产生费用。确认已获得授权并在本机项目根目录的 `.env` 启用真实模式及模型修复，核对模型、超时与修复预算。下例使用 CFG，**不指定题号会提交全部 90 次独立主请求**，每题还可能按服务端配置发起额外修复。第一次采集时也可以在 `--baseline` 后单独列出题号以限定范围。SDK 不重试，不传历史，不将测试目标加入指令。

```sh
node tests/live/run.mjs --live generalization-live --protocol cfg --baseline --workers 3
```

默认串行。指定 `--workers 3` 时最多有三个题目同时运行，主生成和同题修复仍受本机配置限制。每题的 SDK 观察和进程相互隔离。发现任务进程失败后停止领取新题，并等待已开始的请求写完。并发数应匹配本机和上游可用容量，比较耗时要注明调度方式。浏览器采集单独串行运行。

清单位于本机 `test-results/runs/<批次>/manifest.json`。若过程意外中止，在完全相同的实现、题库、配置和指令下追加 `--resume` 可补充原计划中尚无记录的槽位。任一同名 JSON 或 NDJSON 已存在就不能覆盖。失败、残缺和重试结果分开报告。不要在采集过程中修改实现、评测题库、脚本、配置或提交版本。

## 离线复核

运行时审计和浏览器回放读取同一份已保存事件流。回放脚本只访问本机，浏览器需要本地 Chrome 和空闲的 4173 端口。仅检查部分题目时可在批次名后指定题号。报告命令的两个目录使用实际运行生成的名称。

```sh
node tests/live/generalization/audit.mjs generalization-live
node tests/live/generalization/browser.mjs generalization-live
node tests/live/generalization/report.mjs generalization-live audit-XXX browser-XXX
```

- 原始协议、全量严格编译、运行、可操作性与业务结果分别统计。功能达成需对照预期读数、文字或图表，不能仅依赖控件存在、收到事件或命中静态示例。允许替代的有效控件与布局。
- 流中测试使用独立 QuickJS 控制器派发实际事件。只有输入成功、回执前已完成且后续仍保留才算提前交互。输入耗时不是屏幕绘制时间。离线浏览器回放的操作不能替代该指标。
- 对照原文、计算结果、诊断、控件与截图，区分上游异常、模型误解、项目故障和自动化定位偏差。不能确定的标为未核实。若需人工复核，在批次下新建 `review.json`，以题号为键，值含 `pass`（布尔或 null）、`category`（pass、model、project、upstream、automation、unverified）和 `evidence`（证据说明）。把文件名作为报告命令的最后一个参数。复核只补充业务判定，不能重写提交次数、原始生成、严格编译或提前操作。
- 原始文件、截图和轨迹仅保存在本地忽略目录。摘要不含题干、答案、程序源码、控件输入、密钥或原始错误体。分享前仍要检查记录。
