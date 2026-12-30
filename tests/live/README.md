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

批次名用单段名称，以英文字母或数字开头，之后可用英文字母、数字、连字符或下划线，最长 81 个字符。工具会拒绝与内置目录冲突的名称，完整规则见[批次路径校验](batch-paths.mjs)。

| 位置 | 用途 |
| --- | --- |
| `test-results/runs/<批次>/` | 新采集与派生复核。整批保留清单、同题的 JSON 与 NDJSON、报告、截图和轨迹 |
| `test-results/browser/current/` | Playwright 默认临时结果。留证时用 `--output=test-results/browser/<唯一名称>` |
读取工具也能定位旧布局 `test-results/<批次>/`，复核产物写进原批次的独立路径。迁移时整批移动，保留文件之间的对应关系。新旧位置同时有同名批次或出现大小写冲突时工具拒绝操作。使用普通目录和文件。新采集与单独补测使用未用过的名称，普通专项与自然错误专项在提交前拒绝已有 JSON 或 NDJSON 的题。

NDJSON 逐条保留请求选项、版本与指纹、HTTP 结果、下游事件和用量。JSON 保存元数据及回放所需事件。断流后保留两者，优先查看最后一条完整事件。连接重置、超时和上游错误可使采集非零退出，并发队列停止领取新题并等待已开始的题保存证据。进程正常结束只表示采集结束。模型拒答、协议错误和编译异常还须核对终态与诊断。Token 取 API 回执，缺少用量留空。

核对主模型输出时，在每题 NDJSON 查找 `kind: output-boundary`。`data` 只含 `event`（`added` 或 `done`）、`index`（上游输出项序号，从 0 开始）、`kind`（输出项类别）和 `phase`（`commentary`、`final_answer` 或 `unspecified`）。同一 `index` 的开始与结束属于同一输出项。判断正文来自一个还是多个消息时，按 `kind: message` 的 `index` 去重，合看两端的阶段，并和下游诊断、终态对照。`commentary` 单独计作过程说明，`unspecified` 表示该边界的阶段未知。已中断的输出项可能只有 `added`。边界行仅写入 NDJSON，回放继续使用 JSON 的答题事件。

原文、截图、剪贴板和 Trace 只在本机保留。共享报告用题号、协议和指令版本标识样本，列出关键操作、实测值及判定。复现步骤使用公开题库或合成输入。采集不记录认证头，浏览器轨迹不保存上游 HTTP 数据包。

## 评测配置与计数

真实采集从本机设置读取凭据与已登记模型。开发选项只作用于当前批次，不写入页面或环境文件。

| 选项 | 效果 |
| --- | --- |
| `--model`、`--effort` | 选择主模型和强度。普通专项未指定时用首个模型，省略推理字段 |
| `--repair-model`、`--repair-effort` | 在启用修复的评测中指定独立的修复模型与强度。未覆盖的参数使用本机修复设置 |
| `--timeout-ms` | 显式设定单题总时限。省略时使用本机设置。两者都留空时不加项目总时限 |
| `--workers` | 指定独立并发进程数，浏览器同步采集只支持单进程 |

两个强度分别接受 `low`、`medium`、`high`、`xhigh`、`max`。上游拒绝后不自动降档。指定开发覆盖参数时，采集器也会把配置和题目锁定到批次清单。使用原条件和 `--resume` 只补空位。

`submissions` 是本机问题提交数。`calls` 包含各次文档查阅与最终回答请求。`generation` 按轮列出用途、用量、耗时与格式摘要，`usage` 只代表最后一次生成，`repair.requests` 单独记录修复。使用 `round` 和 `index` 联合定位每次上游调用中的输出项。单轮模型能在同一问题内决定是否继续查阅。没有跨题历史。不得把一次提交误计为一次上游调用。

## 组件上下文对照

日常先在仓库根目录运行离线回归。第一条命令不需要密钥。第二条只预览题面、顺序与规模。以下名称均为示例。

```sh
pnpm eval:harness
pnpm eval:harness --plan
```

[开发配置](../evaluation/config.yaml)分别填写 `generation`、`repair` 和 `judge` 的 `model` 与 `effort`。模型 ID 由本机设置登记，API Key 留在服务端。上下文对照只使用 `generation`，默认 `gpt-6-luna`、`max`。不改变页面配置，不调用修复和裁判模型。涉及实际调用时，先取得授权并确认可接受费用。

```sh
pnpm eval:harness --live pilot
pnpm eval:harness --report pilot
```

- `--live` 才联系模型。两组共 8 次主生成，查询会增加后续请求。按题交替先后，每个问题每组只提交一次。真实运行时每组创建独占目录，前缀须未使用。中断后加 `--resume` 仅提交未占用项，已存在半份日志的题保留为缺失。
- 同一批对照共用实验 ID。每次请求前核对已登记组的模型、强度、时限与代码等配置。配置变化时停止发送，避免混入其他批次。报告将采集 JSON 与逐条事件日志交叉核对。
- 两组都使用 C 协议。完整目录组 `full` 与按需组 `lookup` 均由现行目录派生。要检验“只有索引会怎样”，给计划、首次执行、续跑和报告命令都加 `--with-index`，多出 4 次主生成。页面没有这些开发选项。
- `--report` 在本机重新执行原始事件和预登记动作，输出全组概览，并在 `test-results/runs/pilot-full/comparison-…/report.json` 记录逐题差异。两次报告各自保留。先看 `pairs` 的有效配对数，再核对 `matchedUsage` 的同题用量。缺回执时不把部分 Token 合计当成总量。见[指标解释](../../docs/model-evaluation.md#同题对照怎么看)。
- 需要复核某份界面时，运行 `node tests/live/generalization/browser.mjs pilot-lookup G06R1 G07R1 G18R1 G28R1`。将批次后缀换成 `-full` 即可复核另一组。这个命令只回放本地证据，原文、截图与 Trace 留在本机。

## 独立测试与验证

[登记题库](suite/cases.mjs)包含 15 道开发测试和 9 道验证，各题只发起一次独立提交。默认使用 C 协议、3 个并发进程。主生成与修复采用[开发配置](../evaluation/config.yaml)，模型及强度均默认为 `gpt-6-luna` 和 `max`，可分别用上表的选项覆盖。两组采用相同参数。本机设置决定是否启用自动修复、最多额外请求数及其他限制。评测参数不会改写页面设置。

1. 先跑离线测试。安装 Chromium 或使用本机 Chrome，确保 4173 端口可用。批次名每次自行选取，以下命令使用示例名称。离线演练只处理模拟流，不代表真实成绩，不能用于冻结候选。

```sh
node --test --test-concurrency=2 tests/live/suite/*.test.mjs
node tests/live/run.mjs --offline sample-dry --suite test
```

2. 征得真实调用授权并完成项目回归后，启动测试。浏览器回放只访问本机。用本次生成的 `browser-…` 目录名替换下文的 `BROWSER_TEST`。

```sh
node tests/live/run.mjs --live sample-test --suite test --workers 3
node tests/live/generalization/browser.mjs sample-test --suite
node tests/live/suite/report.mjs sample-test BROWSER_TEST
```

3. 用[故障归因准则](../../docs/model-evaluation.md#故障归因与恢复案例)复核测试集，保留首次记录。实现或判据有变化时，须以新批次重新测试。选定候选后，用同一报告和未使用的验证批次名冻结测试。命令记录该批次对应的清单、应用与工具指纹、原始样本、浏览器报告及轨迹摘要。一个测试批次只能绑定一个验证批次。

```sh
node tests/live/suite/report.mjs sample-test BROWSER_TEST --freeze sample-validation
node tests/live/run.mjs --live sample-validation --suite validation --from-test sample-test --workers 3
node tests/live/generalization/browser.mjs sample-validation --suite
node tests/live/suite/report.mjs sample-validation BROWSER_VALIDATION
```

4. 将最后一条命令中的 `BROWSER_VALIDATION` 换成验证批次下的本次浏览器目录名。验证只产生汇总成绩，不支持人工改分或挑选通过的题号。两组的操作前后读数、错误、截图、Trace 和原文均只留在本机。报告的 `complete` 表示证据是否齐备，功能通过率须读 `metrics.functional`。如需续跑，在原采集命令末尾加 `--resume`，只补未占用槽位。已有半份文件的槽位不会自动重发。

测试与验证的评分口径见[验收标准](../../docs/acceptance-criteria.md#62-独立测试与验证)。验证阶段禁止根据结果修改题面、实现、提示或评分规则。同源离线回放不增加独立样本。

## 真实生成基线

[30 道题](../../docs/model-evaluation.md#真实评测题库)独立生成三轮，槽位从 `G01R1` 到 `G30R3`。前 24 题要求交互，其中第 21 至 24 题为留出题，最后六题只需文字。

1. 先完成离线回归并确认本次真实请求已获授权。在[设置页](../../apps/server/README.md#模型配置)配置密钥、模型列表并开启自动修复，核对主模型、超时和修复预算。脚本不读取网页草稿或上次选择。以下 CFG 命令省略题号时提交 **90 个独立问题**，实际调用数还包含按需查阅。每题还可能按 「最多修复请求」 发出有费用的修复请求。主生成与修复的次数和用量分开统计。只采部分槽位时，在 `--baseline` 后列出题号。SDK 不自动重试，题目之间不传历史。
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

[固定题](cases.json)、[动态界面题](dynamic.json)、[基础组件题](foundations.json)、[自然错误题](natural.json)和[咖啡节工作台](festival.json)用于专项。每个题号独立提交一次，专项和独立补测不计入 90 次基线。下列 `--live` 命令均需要手动授权，会产生费用。首次生成对照要求关闭设置中的「启用自动修复」，基线及 `--natural` 要求启用它。自然错误专项使用模型原始输出并按上限处理额外修复，可查看 `strictCompiled`、`strictError`、`repair.requests`、`repair.progress`、`repair.decisions` 和 `committedRepairs`。隔离、未触发、候选被拒和提交成功分别记录。

```sh
node tests/live/run.mjs --live sample-live --protocol cfg LAB BAR TABLE
node tests/live/run.mjs --live natural-live --protocol cfg --natural GROUP SCHEDULE RANGE TEMP FILTER LAB QUOTE OPS POWER CAFE PLAN
node tests/live/run.mjs --live foundations-live --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART
node tests/live/run.mjs --live festival-live --protocol cfg --natural FESTIVAL
node tests/live/generalization/browser.mjs foundations-live --foundations
```

基础组件回放留下原文、可见数据和操作记录，仍需逐题核对控件是否起效。A（`legacy`）直接混排 Markdown、JavaScript 与 JSX。B（`json`）使用严格 JSON Schema 包络。C（`cfg`）使用带 Lark 文法的 `render_ui` 自定义工具。下列 A/B/C 采集固定模型、题序、组件目录、代码和时限，浏览器串行参与，每次采集使用同一份流供页面与记录工具消费。三组共九次提交，末行只读本机记录。

```sh
node tests/live/run.mjs --live sample-c --protocol cfg --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-a --protocol legacy --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-b --protocol json --browser TEMP FILTER LAB
node tests/live/compare.mjs sample-c sample-a sample-b
```

默认对照三题。三组仅采集同一题时可在 `compare.mjs` 末尾加 `--case TEMP`、`--case FILTER` 或 `--case LAB`，不补发请求。`firstInput` 是首轮输入，`answerInput`、`answerOutput` 只含最终生成。`totalInput`、`totalOutput` 合并查阅、最终生成与修复，`receipts` 给出有回执的次数和总请求数。回执不全时合计留空。

查看 `<题号>-<协议>/report.json`、截图与 trace。报告分别保留外层协议、严格编译、执行、用量、时序、交互和业务检查点。Legacy 无独立包络，需另外核对混排解析。对照 [TEMP](temperature.json) 的读数和样式及另外两题的预期，业务检查点只覆盖指定读数。对比前先核对 `head`、`fingerprint`、`version` 和 `instructionsHash`。区分 `firstText`、`firstProgram`、`firstBinding`、`firstComputed` 和终态 `elapsed`。浏览器的 `firstInteractionMs` 包含按键与观察开销，结合 `generationProbe`、`retention` 和终态操作判断是否属于生成期。

## 受控修复

先用模拟响应验证固定残缺样本，再决定是否授权真实复核。下列两个 `--live` 调用各最多请求一次修复，不发主生成请求。普通样本检查残缺换算和缺标签控件，网页自动修复关闭时仍可显式运行。使用 `--reference` 时，须配置密钥、主模型并开启自动修复，且使用独立新批次。它只允许修一个固定引用，检查修复期间的输入、后续正文、原字段名与绑定保留，以及修复后的摘要更新。查看 `repair.ndjson` 中的请求、回执、用量和核对结果。

```sh
node tests/live/repair.mjs --offline repair-smoke
node tests/live/repair.mjs --offline reference-smoke --reference
node tests/live/repair.mjs --live repair-live
node tests/live/repair.mjs --live reference-live --reference
```

### 跨块引用与配置导出

以下命令从固定合成源码运行 A（`legacy`）、B（`json`）、C（`cfg`）。源码用 `JSON.stringify` 导出实验配置，错误片段是相邻简写 `记忆,memory`。合规候选只把该片段改成 `记忆:memory`。真实复核需要先授权，并在本机设置配置模型和密钥，启用自动修复。每种协议最多发一次修复请求，整批最多三次，没有主生成请求。脚本把授权范围固定为一个目标，保留本机配置的修复模型和时限。

```sh
node --test tests/live/repair-properties.test.mjs
node tests/live/repair-properties.mjs --offline repair-properties-smoke
node tests/live/repair-properties.mjs --live repair-properties-live
```

每次使用新的批次名。脚本在正式 SDK 等待期间切换已发布的记忆开关并追加复制按钮和说明。修复完成后，用 QuickJS 读取 `CopyButton.text`，核对精确的三项 JSON、等待期间的状态、修复后两次操作及原绑定。最后用修复记录重建有效原文，在另一 QuickJS 实例中严格重编并重做操作。核对 `report.json` 和三份 NDJSON 中的合成原文、请求范围、模型建议、拒绝原因、用量、耗时和复制值。离线用量来自固定模拟回执，复制核对基于按钮文本。

独立新生成可以沿用同一模型和修复配置，单独采集同一道预登记题。每行独立提交一次，按照模型选择查阅文档，并可能按设置追加修复请求。用 `repair.calls`、`repair.decisions` 和 `committedRepairs` 分别核对请求、决策和生效记录。原文通过严格编译及业务检查时记为首次生成通过。

```sh
node tests/live/run.mjs --live generation-a --protocol legacy --natural LAB
node tests/live/run.mjs --live generation-b --protocol json --natural LAB
node tests/live/run.mjs --live generation-c --protocol cfg --natural LAB
```

用 `node tests/live/replay.mjs <生成批次> LAB` 离线复核各批次的交互和复制证据。

在 `<题号>.ndjson` 按版本对应 `repair.status` 的 `candidate`、相邻 `repair.records` 与 `program.snapshot`，再查看 `kind: runtime` 的 `result.status`。只有 `committedRepairs` 中 `method: model` 的记录可计为模型修复生效。`result.status: rejected` 的 `diagnostic` 提供本机拒绝原因。终态前的 `repair.baseline` 是原文编译的备用程序，采集 JSON 的 `meta.repair.baseline` 记录本机是否试算以及结果。未生效的累计候选使 `meta.runtimeEnd` 记录为部分可用或失败。已生效的旧修复会保留，未曾生效时可用备用程序保留独立后文。备用提交后，`committedRepairs` 保留该帧自带的本地记录。QuickJS 采集和浏览器回放按各自操作时点试算，结果应结合各自轨迹和当时的控件状态核对。

### A 类页签选项映射

用内置合成原文复现 A（`legacy`）的页签选项冲突。初始值和重置按钮使用 `rate`，三个静态选项原先只有中文标签。收尾时仅授权重建静态选项数组，响应枚举只接受已有标签或放弃。复核时检查收尾前的独立样本控件、等待响应时的再次操作，以及修复后两次切换和重置是否保留样本值。严格重编使用本机保存的合成原文与获准编辑。

```sh
node --test tests/live/repair-option.test.mjs
node tests/live/repair-option.mjs --offline repair-option-smoke
node tests/live/repair-option.mjs --live repair-option-live
```

使用新批次名。真实复核需先授权并在本机启用自动修复，整批最多一次局部模型请求，主生成请求为零。可在 `A-legacy.ndjson` 和 `report.json` 查看授权范围、所选标签或拒绝原因、用量、操作结果和耗时。

### 局部 JSX 与计算单元修复

脚本以固定合成原文复现局部错误。默认 `TOOLTIP` 核实提示与有可访问名称的图标都得到保留，`OWNER` 核实负责人输入、关联状态、客群和已经填写的备注，`STEPPER` 核实数量上限、独立物料读数和备注。A（`legacy`）、B（`json`）、C（`cfg`）各使用同一业务判据。内容闭合且授权检查通过后，SDK 才收到一个单元。先在 QuickJS 中试算，再触发实际事件，最后用生效源码严格重编并重复操作。

```sh
node --test tests/live/repair-units.test.mjs
node tests/live/repair-units.mjs --offline unit-repair-smoke
node tests/live/repair-units.mjs --live unit-repair-live
```

扩展题 `TOOLTIP_UNLABELED` 单独复核原先无可访问名称的装饰图标，提示与滑块仍须可用。`CHECKBOX` 验证新增独立布尔状态后可勾选、取消，备用箱数保持不变。`PACKING` 核对完整 JS 声明保留依赖，8 批和 11 批分别应准备 14 箱和 18 箱。严格编译成功的错误算式仍会在业务检查中失败。

```sh
node tests/live/repair-units.mjs --offline unit-repair-extra TOOLTIP_UNLABELED CHECKBOX PACKING
node tests/live/repair-units.mjs --live unit-repair-extra-live TOOLTIP_UNLABELED CHECKBOX PACKING
```

派生输入组验证读写关系。`SCALE` 检查重量与份数双向换算，`SWITCH_INVERSE` 检查两个开关始终互斥，`SELECT_DERIVED` 检查切换路线后的有效回退、重新选择和摘要。三题都核对请求中的 `scope.fixedProps`。在等待请求时继续操作，检查无关备注仍保留。不能用写回任意状态或任一读数变化替代业务判定。

```sh
node tests/live/repair-units.mjs --offline unit-repair-derived SCALE SWITCH_INVERSE SELECT_DERIVED
node tests/live/repair-units.mjs --live unit-repair-derived-live SCALE SWITCH_INVERSE SELECT_DERIVED
```

独立题 `SIZE_MODE` 在数值状态和布尔开关之前放一个未知属性，检查模型能否同时修复多处问题。候选必须同步 16、22 两档字号和开关，且保留等待期间输入的备注。

```sh
node tests/live/repair-units.mjs --offline unit-repair-size SIZE_MODE
node tests/live/repair-units.mjs --live unit-repair-size-live SIZE_MODE
```

每次使用新批次名。真实命令需单独授权，在本机配置并启用自动修复。每题三种协议各最多一次局部修复，主生成请求为零。前三组各最多九次，独立题最多三次。列出全部十题时最多三十次。各题的 NDJSON 保存合成原文、授权投影、候选和拒绝、实际试算与操作。`report.json` 汇总原始错误类别、请求和用量、耗时及结果。未收到 HTTP 响应时，`repair-transport` 与 `cases[].network` 只保留已知传输错误短码或 `unknown`，不记录异常正文和请求头。离线回执和用量来自模拟。Tooltip 在 QuickJS 中核对提示属性及原控件操作，悬停和聚焦效果归浏览器验收。

## 独立离线复核

以下命令复用已保存的首轮材料。重编译用原始 NDJSON 增量和估计的到达节奏运行当前编译器与 QuickJS，另存带时间戳的 recheck 报告。看 `prefixOnly`、`sameProgram`、诊断和运行拒绝。浏览器回放使用保存的快照，通过本机代理拦截请求，另建 `browser-replay-<时间与后缀>/`，保存原文对照、页面读数、操作、截图和 trace。已经完整接收且无需修复的原文，可以用 `rebuild-view.mjs` 生成独立批次再回放。以上都不重算真实生成或首个交互时间。

```sh
node tests/live/recompile.mjs sample-live LAB BAR TABLE
node tests/live/replay.mjs sample-live LAB BAR TABLE
node tests/live/rebuild-view.mjs sample-live rebuilt-view LAB
node tests/live/replay.mjs rebuilt-view LAB
```

先看 HTTP、终态和预算，再比原文、严格编译、逐块编译、运行拒绝及浏览器结果。区分上游中断、模型偏差、解析或运行缺陷及定位失误。[故障归因与恢复案例](../../docs/model-evaluation.md#故障归因与恢复案例)提供判读示例。复核自己的采集结果时，将上例的批次名和题号换成实际输入，使用不同的输出批次保留首次结果。

LAB 回放先等待延迟控件就绪，通过角色定位任务数、分析视图与四项准备清单。核对任务数 110、费用 18.48 美元、82.5 分钟，以及选一项后的 1/4 和 25%。`checks` 中 `true` 表示有通过证据，`false` 表示有不符证据，`null` 表示前提或读数不足。`attempts`、`observations.lab` 和 `steps` 保留定位、受控读数及本次复制证据。`labClipboardWritten` 核对是否有这一次写入，`labCopyIncludesCurrentTaskAndCost` 与 `labCopiedNumbersMatch` 分别核对复制字段的精确值和有限浮点表示误差。另查原始剪贴板文案、精度及分析图表含义。业务读数缺少前提时标为未核实，复验结果独立留存。

## 离线性能对照

从仓库根目录运行，保留独立的性能日志与浏览器结果目录。

```powershell
node tests/live/benchmark-stream.mjs
node tests/live/benchmark-subtrees.mjs
node tests/live/benchmark-views.mjs
pnpm test:e2e tests/e2e/stream-performance.spec.ts --workers=1 --output=test-results/browser/local-perf
$env:IUI_BENCH_WORKER='1'
try { pnpm test packages/runtime/src/worker-boundary.test.ts --silent=false } finally { Remove-Item Env:IUI_BENCH_WORKER }
node tests/live/measure-instructions.mjs
```

- 流脚本比较本机 SSE 实体字节、首份快照交付和日志写入时间。[基准脚本](benchmark-stream.mjs)默认使用合成输入，便于在全新检出中重复测量。只测日志可加 `--journal-only`。
- [大容器基准](benchmark-subtrees.mjs)用三种协议分片发送同一份界面，默认追加 400 项正文。先把滑块改到 37，核对末尾读数 111、与整份程序的一致性、完整回放的字节数与重放结果。快速检查可加 `--children 8`。
- 动态视图基准测量固定 QuickJS 更新。Worker 用例对比单次与重复宿主复核，不含 VM 与绘制。浏览器用例记录输入到数值更新和第二个动画帧的分位数，后者近似一次绘制机会。
- 指令测量比较首轮索引、完整紧凑版与展开版的 UTF-8 字节、UTF-16 长度和摘要。已有 Python、tiktoken 和 `o200k_base` 分词表时可加 `--tokens`，首次加载分词表可能访问网络。测量只包含 `instructions`，真实消耗以 API 回执为准。
