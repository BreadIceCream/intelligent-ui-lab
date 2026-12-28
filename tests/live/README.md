# 模型专项采集和离线复核

正式的 30 题、每题三轮独立采集与核验见[真实生成基线](generalization/README.md)。本页以下命令用于专项抽查，不计入这 90 次基线。

[12 道固定用例](cases.json)记录输入和期望。LAB 沿用真实模式用户示例，其余题目覆盖计算、不同数据结构及纯文字。另有[三道动态界面题](dynamic.json)，可用三个协议分别生成并回放。用例不写入系统指令。所有命令在仓库根目录运行。付费调用与常规测试隔离。

## 本机目录

命令接收批次名，例如 `agent-lab-01`，不要传路径。批次名以字母或数字开头，只用英文字母、数字、下划线和连字符，最多 81 个字符。避免使用保留目录名。

| 位置 | 用途 |
| --- | --- |
| `test-results/runs/<批次名>/` | 采集、断流原文、审计、回放与汇总。批次内部的同名 JSON 与 NDJSON 以及子报告须一起保留 |
| `test-results/browser/current/` | Playwright 的默认临时目录。留证时改用 `--output=test-results/browser/<唯一目录>` |
| `checks/`、`performance/`、`investigations/`、`demos/` | 在 `test-results/` 下分别保存本机检查、性能对照、排错材料与演示 |

迁移旧记录时整批移入 `runs/`。读取工具也能定位原先直接位于 `test-results/` 的单一批次。同名目录同时存在于新旧位置时会拒绝操作。旧记录可回放，续跑还需通过版本、实现、测试工具、题库和配置指纹校验。不要改写旧清单来绕过校验。

## 保护首轮记录

每次使用独立的批次名。普通专项和自然错误专项只要发现同题的 `.json` 或 `.ndjson`，就会在提交前拒绝重复采集。泛化基线的 `--resume` 仅补齐两份文件都不存在的题目。中断后先保留原目录，用事件日志核对最后一次收到的内容，单独补测时换批次名。

连接在响应前重置、收到响应头后断流或超时时，采集会以非零状态结束。并发任务停止领取新题，已开始的题目继续写完证据。模型拒答、协议不合法和局部编译错误按回答质量记录，须另看终态、诊断和交互结果。进程正常退出只表示采集完成。

## 基础组件专项

[六道合成题](foundations.json)与模型实验下拉框同源，覆盖带单位的选项、精确输入、区间与多选、页签、浮层、图表排序和行内状态。先按下节做离线验收。以下真实命令需要上游授权及已启用模型修复，会产生费用。批次名必须和已有结果区分。

```sh
node tests/live/run.mjs --live foundation-live --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART
node tests/live/generalization/browser.mjs foundation-live --foundations
```

主生成逐题独立，保留第一份结果。并发模式只用于非浏览器采集，说明见[基线运行方式](generalization/README.md#真实请求)。第二行读取采集结果，在本机打开浏览器并拦截请求，留下原文、可见数据和尝试操作的证据。每题仍需根据实际界面操作并核对预期，生成成功不等于功能达标。

## 先离线

运行 `pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=3`、`pnpm test:e2e --workers=3 --trace retain-on-failure`。另可用下列命令确认日志采集。此模式使用固定的局部错误模拟流，只验证诊断、后续快照和日志机制，不统计为对应题目的真实结果。

```sh
node tests/live/run.mjs --offline trace-smoke --protocol cfg LAB
node tests/live/run.mjs --offline browser-smoke --protocol cfg --browser TEMP
```

## 真实请求

### 自然错误专项

原生计算专项在公开八题外增加 GROUP（分组去重）、SCHEDULE（排班循环）和 RANGE（输入解析和中位数）。这些题保留在测试工具中，未进入生成指令。离线验证通过后，可在授权范围内运行：

```sh
node tests/live/run.mjs --live <新批次名> --protocol cfg --natural GROUP SCHEDULE RANGE TEMP FILTER LAB QUOTE OPS POWER CAFE PLAN
```

真实回答独立留证。用 `node tests/live/replay.mjs <批次名> <题号...>` 复核用户操作。首个绑定和最终快照的时间由服务端采集，不能直接等同首个可见交互时间。

先通过离线回归。启用真实模式与模型修复后，用独立批次名运行以下命令。每题一次主生成，按 `IUI_REPAIR_MAX_REQUESTS` 限制额外请求次数。普通首次生成对照仍拒绝额外调用。

```sh
node tests/live/run.mjs --live natural-a --protocol cfg --natural TEMP FILTER LAB QUOTE OPS POWER CAFE PLAN
```

新增题目和检查点见 [natural.json](natural.json)。不注入损坏源码。先看 `strictCompiled`、`strictError` 和原始流，再核对 `repair.requests`、`repair.progress`、`committedRepairs` 与实际交互。一次请求可以修多个目标。只隔离、未触发、候选被拒和成功提交须分开报告。

### 单次对照和固定故障

对于已收到完整终态的样本，可在本机重新编译并离线回放界面。下列命令保留原始分段，独立生成新快照。不调用上游，不能把重新编译的结果算作新生成或模型修复。

```sh
node tests/live/rebuild-view.mjs native-cfg-02 native-view-03 OPS PLAN LAB
node tests/live/replay.mjs native-view-03 OPS PLAN LAB
```

首轮、复验与重放的区别见[模型评测的故障归因](../../docs/model-evaluation.md#故障归因与恢复案例)。

如本机保留首轮自然错误记录，可运行 `node tests/live/check-computation.mjs`，用现有编译器对 LAB、OPS、PLAN 的原始 CFG 前缀做严格和增量编译。测试额外追加最小读数控件核对状态联动，不能把这些读数算作真实模型生成的完整界面。

首次生成对照保持 `IUI_ENABLE_MODEL_REPAIR=0`。修复专项使用固定的残缺温度换算与缺标签的湿度滑块，单独记录请求格式、响应、用量、各次试算与交互结果。先运行 `node tests/live/repair.mjs --offline repair-a`。离线通过且已授权后，`node tests/live/repair.mjs --live repair-b` 在真实模式可用时明确发起一次付费修复请求。此命令独立于网页自动修复开关，未配置时使用主模型和专项默认值，不更改本地设置。批次名不可重复使用，证据见 `test-results/runs/<批次名>/repair.ndjson`。

需要项目根目录的本机配置和真实请求授权。以下命令会产生模型调用费用，每个题号提交一次，按顺序发送。选择未用过的批次名，保留首轮证据。上游网络故障或非 200 响应会中止后续付费请求，已经写出的事件仍可用于排查。

```sh
node tests/live/run.mjs --live sample-run --protocol cfg LAB BAR TABLE LINE DONUT Q21 FILTER DATE Q19 Q28 GEO DATA
```

在 `test-results/runs/<批次名>/` 查看文件。每题的 NDJSON 逐步追加合成输入、代码版本、指令和格式指纹、请求选项、HTTP 状态、下游 SSE、用量、编译诊断和实际快照。采集结束后按原始增量重新编译并运行快照，记录严格编译与最后有效版本是否相同、隔离执行拒绝的阶段及最终树。JSON 保存供浏览器回放的事件序列。Token 只取 API 终态报告的输入与输出总数。拒答、截断、取消或上游未返回时可能缺失，不能按零统计。

## 三组受控实验

先离线验证，真实运行下列三条命令总计最多发起 9 次请求。三组固定同一模型、题序、题目与组件目录，浏览器参与每次采集。每轮换新的批次名，严禁覆盖失败证据。

```sh
node tests/live/run.mjs --live sample-c --protocol cfg --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-a --protocol legacy --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-b --protocol json --browser TEMP FILTER LAB
node tests/live/compare.mjs sample-c sample-a sample-b
```

末行只读本机文件，汇总相同代码、模型、时限和题目的终态、严格编译、用量、交互时间和检查点。它不会把某个数字出现在预览里直接判成业务通过。

温度题与样式目标见 [TEMP](temperature.json)，另两题沿用原题库。浏览器在本机 Vite 页面中提交，代理替换本轮回答 ID，将同一份流交给页面和采集器；不复制上游调用。查看 `<题号>-<协议>/report.json`、截图和 `trace.zip`。时间从本机转发请求起算，`elapsed` 是收到流终态的时间，`firstInteractionMs` 是自动化首次观察到受控值实际改变的时间，含轮询和按键开销。无控件、定位不到或无法观察到变化记为未测。检查初始、操作、计算、外观及需要的其余功能，不得仅依据终态或 `businessTarget` 判分。

协议合法性只看完整原文的外层，A 无独立包络，需另外检查混排解析。严格编译、快照执行、浏览器交互独立报告。重放只能补充本次证据，不能重算真实首个交互时间。

## 不请求模型的编译和浏览器复核

先用同一份 NDJSON 在当前编译器和 QuickJS 中重放。工具基于下游收到增量的时间估算合并次数，时序与服务端不完全相同。即使采集进程意外退出，也能读出最后一个完整事件之前的记录。每次复核独立写入带时间戳的 JSON，包含新诊断、拒绝原因、最终程序和树。`prefixOnly` 表示原回答没有完成，此时不强行补全源文，`sameProgram` 比较可用版本，忽略版本号。编译失败处恢复后，可用版本可能前移。

```sh
node tests/live/recompile.mjs sample-run LAB FILTER BAR
```

再回放浏览器。这里用保存的快照验证当时的渲染和交互，不能代替重编译。每次回放都在批次下创建独立的 `browser-replay-<时间与随机后缀>/`，报告为其中的 `report.json`。命令行会打印完整路径。

```sh
node tests/live/replay.mjs sample-run LAB BAR TABLE
```

浏览器拦截请求，回放已保存的消息，保存原文对照、页面文字、操作、截图和 Playwright Trace。流终态与控件实际就绪分开记录。回放先等待按需加载的控件，识别不到或目标不唯一时检查 `attempts`、`observations` 和截图。已完成的独立操作仍可核对。生成后的回放不计为生成期操作。

LAB 核对任务数 110、费用 18.48、耗时 82.5 分钟、四项准备清单和复制结果。检查项 `true` 表示有通过证据，`false` 表示观察到不符，`null` 表示缺少可判定的前提。复制字段的精确数值和仅相差浮点表示误差的数值分别记录。查看 `steps` 中的原始剪贴板内容，不能用数值近似掩盖文案或精度问题。独立核对分析图表的含义，切换成功不能证明图中数据或拓扑正确。

## 归因

1. 先看上游 HTTP、流终态、预算与是否取消。中途截断只说明收到了前缀。
2. 再对比接收的原文、逐块编译和完整的严格编译。合法契约输入在切分后失败，优先排查项目解析器。模型写出未注册字段或不允许的语法，登记模型输出偏差，再判断是否需要扩展协议或说明。
3. 对比执行结果、最后有效版本和目标属性。模型计算错误、沙箱拒绝非法值、宿主错误拒绝合法集合三者分别记录。
4. 核对浏览器中的实际读数与控制器。区分界面问题、模型遗漏、测试定位错误与尚未核实的行为。项目修复后用原始样本验证，不能覆盖首次成绩。

## 指令体积

在仓库根目录运行 `node tests/live/measure-instructions.mjs`，比较三种协议中展开与紧凑两种指令的 UTF-8 字节数、字符串长度和摘要。在已有 Python、tiktoken 和 o200k_base 分词表时，可加 `--tokens` 做本地 Token 对照。分词表首次加载可能需要网络。该脚本不读取真实凭据、不提交用户问题，测量对象只有 `instructions`，不含 `input`、工具定义、推理或生成内容。真实消耗以模型回执为准。

## 离线性能对照

从项目根目录独立运行以下命令，无需凭据。首次运行时选用新的测试结果目录。

```powershell
node tests/live/benchmark-stream.mjs
pnpm test:e2e tests/e2e/stream-performance.spec.ts --workers=1 --output=test-results/browser/local-perf
$env:IUI_BENCH_WORKER='1'
try { pnpm test packages/runtime/src/worker-boundary.test.ts --silent=false } finally { Remove-Item Env:IUI_BENCH_WORKER }
```

传输脚本发送本机生成的 SSE，首份程序后等待接收端确认，检查解压后的每个字节。比较不含 HTTP 头和分块标记的实体大小，记录首次程序交付时间与日志写入时间。保留了 dynamic-view-a10、b10、c10 三批记录的机器可再加 `--history` 使用九份实际回答；同时加 `--paced` 按从首个增量开始的原始间隔发送，跳过上游首字等待。复核时注意字节与延迟并非同一指标。

浏览器用例记录输入到数值元素更新和第二个动画帧的分位数。后者近似一次绘制机会，并非实际屏幕采样。Worker 用例复用固定打包回复，对照宿主单次与重复复核的开销，不含 VM 和浏览器绘制。

对比运行时先看 `head`、`fingerprint`、`version` 和 `instructionsHash`。指纹涵盖源码、锁文件及测试目录，便于识别同一提交上的未提交变更。区分 `firstText`、`firstProgram`、`firstBinding`、`firstComputed` 和 `elapsed`。超时或中断优先看流终态，强制编译前缀产生的未闭合提示不能替代首次故障。

产物可能含模型返回的文本，只用于本机诊断。禁止提交原始流、未脱敏截图或 trace。正式请求不记录认证头，不把上游 HTTP 数据包写入浏览器 trace。
