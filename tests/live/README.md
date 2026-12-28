# 模型评测命令

在仓库根目录运行本页命令。[模型评测](../../docs/model-evaluation.md)说明题库、判据和历史成绩，本页用于采集与复核。预登记题使用合成输入，题干可以发送给模型，验收答案和操作计划只用于本机审计。

## 先离线

按[开发流程](../../docs/development-workflow.md)完成类型检查、构建、单元测试和浏览器回归，再用新批次演练采集。

```sh
node --test tests/live/generalization/summary.test.mjs tests/live/generalization/early.test.mjs tests/live/generalization/audit.test.mjs
node tests/live/run.mjs --offline trace-smoke --protocol cfg LAB
node tests/live/run.mjs --offline browser-smoke --protocol cfg --browser TEMP
node tests/live/run.mjs --offline baseline-smoke --protocol cfg --baseline G01R1 G25R1
```

`run.mjs --offline` 使用固定模拟流。即使指定具体题号，演练也只检验采集、诊断和日志流程。只有本页明确标为 `--live` 的采集或修复命令会请求模型。离线浏览器工具只访问本机，通用基线回放使用本地 Chrome 和 4173 端口。分词表的首次下载另见[离线性能对照](#离线性能对照)。

## 批次与证据

批次名用单段名称，以英文字母或数字开头，之后可用英文字母、数字、连字符或下划线，最长 81 个字符。保留名包含 `runs`、`browser`、`checks`、`demos`、`investigations`、`performance`、`maintenance`、`tiktoken-cache` 和 `stream-ab-1`。

| 位置 | 用途 |
| --- | --- |
| `test-results/runs/<批次>/` | 新采集与派生复核。整批保留清单、同题的 JSON 与 NDJSON、报告、截图和轨迹 |
| `test-results/browser/current/` | Playwright 默认临时结果。留证时用 `--output=test-results/browser/<唯一名称>` |
| `test-results/checks/`、`performance/`、`investigations/`、`demos/` | 分别保存本机检查、性能对照、排错与演示。独立运行的日志使用新目录 |

读取工具也能定位旧布局 `test-results/<批次>/`，复核产物写进原批次的独立路径。迁移时整批移动，保留文件之间的对应关系。新旧位置同时有同名批次或出现大小写冲突时工具拒绝操作。使用普通目录和文件。新采集与单独补测使用未用过的名称，普通专项与自然错误专项在提交前拒绝已有 JSON 或 NDJSON 的题。

NDJSON 逐条保留请求选项、版本与指纹、HTTP 结果、下游事件和用量。JSON 保存元数据及回放所需事件。断流后保留两者，优先查看最后一条完整事件。连接重置、超时和上游错误可使采集非零退出，并发队列停止领取新题并等待已开始的题保存证据。进程正常结束只表示采集结束。模型拒答、协议错误和编译异常还须核对终态与诊断。Token 取 API 回执，缺少用量留空。

原文、截图、剪贴板和 trace 仅保存在本机忽略目录。分享前先脱敏，只分享需要的摘要。采集不记录认证头，浏览器轨迹不保存上游 HTTP 数据包。

## 真实生成基线

[30 道题](../../docs/model-evaluation.md#真实评测题库)独立生成三轮，槽位从 `G01R1` 到 `G30R3`。前 24 题要求交互，其中第 21 至 24 题为留出题，最后六题只需文字。

1. 先完成离线回归并确认本次真实请求已获授权。在[设置页](../../apps/server/README.md#模型配置)配置密钥、模型列表并开启自动修复，核对主模型、超时和修复预算。脚本使用首个已保存模型，不读取网页草稿或上次选择。以下 CFG 命令省略题号时提交 **90 次独立主请求**。每题还可能按 「最多修复请求」 发出有费用的修复请求。主生成与修复的次数和用量分开统计。只采部分槽位时，在 `--baseline` 后列出题号。SDK 不自动重试，题目之间不传历史。
2. 使用新批次名采集。默认串行，`--workers 3` 允许三个题在独立进程中并行。比较耗时时注明调度方式。保留 `manifest.json`、首轮事件和失败样本。中断后以相同参数加 `--resume`，只补原清单中 JSON 和 NDJSON 都不存在的槽位。续跑会核对提交、Node 与 SDK 版本、源码、锁文件、`tests/live/`、题库、指令、协议格式和采集配置。评测目录中的说明改动也会改变源码指纹。条件变化时另开批次。
3. 对同一份记录做 QuickJS 审计与离线浏览器回放，再汇总各自的 `report.json`。目录参数替换为工具打印的实际名称。审计和回放也接受题号以限定范围。

```sh
node tests/live/run.mjs --live baseline-live --protocol cfg --baseline --workers 3
node tests/live/generalization/audit.mjs baseline-live
node tests/live/generalization/browser.mjs baseline-live
node tests/live/generalization/report.mjs baseline-live audit-XXX browser-XXX
```

逐题核对原文协议、全量严格编译、快照执行、可操作性与业务读数。自动化看到控件、事件或页面变化，只能证明对应的现象。功能判定以操作后的数值、文字和图表为准，接受有效的等价控件和布局。基线的提前交互由独立 QuickJS 控制器在采集时测试，要求操作在收到上游终态回执前完成，且结果被后续快照保留。该用时不包含屏幕绘制。

需要人工复核时，可在批次下新建 `review.json`，以槽位为键填写 `pass`（布尔值或 null）、`category`（`pass`、`model`、`project`、`upstream`、`automation` 或 `unverified`）和非空 `evidence`。报告命令末尾加 `review.json`。报告保留未核实项，人工复核只补充业务判定。

## 真实专项和 A/B/C 对照

[固定题](cases.json)、[动态界面题](dynamic.json)、[基础组件题](foundations.json)和[自然错误题](natural.json)用于专项。每个题号有一次主生成，专项和独立补测不计入 90 次基线。下列 `--live` 命令均需要手动授权，会产生费用。首次生成对照要求关闭 设置中的「启用自动修复」，基线及 `--natural` 要求启用它。自然错误专项使用模型原始输出并按上限处理额外修复，可查看 `strictCompiled`、`strictError`、`repair.requests`、`repair.progress` 和 `committedRepairs`。隔离、未触发、候选被拒和提交成功分别记录。

```sh
node tests/live/run.mjs --live sample-live --protocol cfg LAB BAR TABLE
node tests/live/run.mjs --live natural-live --protocol cfg --natural GROUP SCHEDULE RANGE TEMP FILTER LAB QUOTE OPS POWER CAFE PLAN
node tests/live/run.mjs --live foundations-live --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART
node tests/live/generalization/browser.mjs foundations-live --foundations
```

基础组件回放留下原文、可见数据和操作记录，仍需逐题核对控件是否起效。A（`legacy`）直接混排 Markdown、JavaScript 与 JSX。B（`json`）使用严格 JSON Schema 包络。C（`cfg`）使用带 Lark 文法的 `render_ui` 自定义工具。下列 A/B/C 采集固定模型、题序、组件目录、代码和时限，浏览器串行参与，每次采集使用同一份流供页面与记录工具消费。三组共九次主请求，末行只读本机记录。

```sh
node tests/live/run.mjs --live sample-c --protocol cfg --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-a --protocol legacy --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-b --protocol json --browser TEMP FILTER LAB
node tests/live/compare.mjs sample-c sample-a sample-b
```

查看 `<题号>-<协议>/report.json`、截图与 trace。报告分别保留外层协议、严格编译、执行、用量、时序、交互和业务检查点。Legacy 无独立包络，需另外核对混排解析。对照 [TEMP](temperature.json) 的读数和样式及另外两题的预期，业务检查点只覆盖指定读数。对比前先核对 `head`、`fingerprint`、`version` 和 `instructionsHash`。区分 `firstText`、`firstProgram`、`firstBinding`、`firstComputed` 和终态 `elapsed`。浏览器的 `firstInteractionMs` 包含按键与观察开销，结合 `generationProbe`、`retention` 和终态操作判断是否属于生成期。

## 受控修复

先用模拟响应验证固定残缺样本，再决定是否授权真实复核。下列两个 `--live` 调用各最多请求一次修复，不发主生成请求。普通样本检查残缺换算和缺标签控件，网页自动修复关闭时仍可显式运行。使用 `--reference` 时，须配置密钥、主模型并开启自动修复，且使用独立新批次。它只允许修一个固定引用，检查修复期间的输入、后续正文、原字段名与绑定保留，以及修复后的摘要更新。查看 `repair.ndjson` 中的请求、回执、用量和核对结果。

```sh
node tests/live/repair.mjs --offline repair-smoke
node tests/live/repair.mjs --offline reference-smoke --reference
node tests/live/repair.mjs --live repair-live
node tests/live/repair.mjs --live reference-live --reference
```

## 独立离线复核

以下命令复用已保存的首轮材料。重编译用原始 NDJSON 增量和估计的到达节奏运行当前编译器与 QuickJS，另存带时间戳的 recheck 报告。看 `prefixOnly`、`sameProgram`、诊断和运行拒绝。浏览器回放使用保存的快照，通过本机代理拦截请求，另建 `browser-replay-<时间与后缀>/`，保存原文对照、页面读数、操作、截图和 trace。已经完整接收且无需修复的原文，可以用 `rebuild-view.mjs` 生成独立批次再回放。以上都不重算真实生成或首个交互时间。

```sh
node tests/live/recompile.mjs sample-live LAB BAR TABLE
node tests/live/replay.mjs sample-live LAB BAR TABLE
node tests/live/rebuild-view.mjs sample-live rebuilt-view LAB
node tests/live/replay.mjs rebuilt-view LAB
```

先看 HTTP、终态和预算，再比原文、严格编译、逐块编译、运行拒绝及浏览器结果。区分上游中断、模型偏差、解析或运行缺陷及定位失误。[故障归因与恢复案例](../../docs/model-evaluation.md#故障归因与恢复案例)提供判读示例。仅在本机有脚本指定的历史 CFG 前缀时运行 `node tests/live/check-computation.mjs`。没有该记录时按上面的流程重编译自己留存的样本。额外读数探针属于本机复核。

LAB 回放先等待延迟控件就绪，通过角色定位任务数、分析视图与四项准备清单。核对任务数 110、费用 18.48 美元、82.5 分钟，以及选一项后的 1/4 和 25%。`checks` 中 `true` 表示有通过证据，`false` 表示有不符证据，`null` 表示前提或读数不足。`attempts`、`observations.lab` 和 `steps` 保留定位、受控读数及本次复制证据。`labClipboardWritten` 核对是否有这一次写入，`labCopyIncludesCurrentTaskAndCost` 与 `labCopiedNumbersMatch` 分别核对复制字段的精确值和有限浮点表示误差。另查原始剪贴板文案、精度及分析图表含义。业务读数缺少前提时标为未核实，复验结果独立留存。

## 离线性能对照

从仓库根目录运行，保留独立的性能日志与浏览器结果目录。

```powershell
node tests/live/benchmark-stream.mjs
node tests/live/benchmark-views.mjs
pnpm test:e2e tests/e2e/stream-performance.spec.ts --workers=1 --output=test-results/browser/local-perf
$env:IUI_BENCH_WORKER='1'
try { pnpm test packages/runtime/src/worker-boundary.test.ts --silent=false } finally { Remove-Item Env:IUI_BENCH_WORKER }
node tests/live/measure-instructions.mjs
```

- 流脚本比较本机 SSE 实体字节、首份快照交付和日志写入时间。已有[脚本](benchmark-stream.mjs)所需历史样本时，`--history` 复用九份记录，`--paced` 配合 `--history` 从首个增量起还原间隔，省略上游首字等待。历史缓存属于本机产物，缺失时直接运行默认合成样本。只测日志可加 `--journal-only`。
- 动态视图基准测量固定 QuickJS 更新。Worker 用例对比单次与重复宿主复核，不含 VM 与绘制。浏览器用例记录输入到数值更新和第二个动画帧的分位数，后者近似一次绘制机会。
- 指令测量比较展开与紧凑版本的 UTF-8 字节、UTF-16 长度和摘要。已有 Python、tiktoken 和 `o200k_base` 分词表时可加 `--tokens`，首次加载分词表可能访问网络。测量只包含 `instructions`，真实消耗以 API 回执为准。
