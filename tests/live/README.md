# 模型评测命令

在 Git 工作副本根目录执行。采集和离线修复检查会读取提交号，下载的源码 ZIP 缺少这项信息。评测方法和历史结果见[模型评测](../../docs/model-evaluation.md)。预登记的题干可发送给模型，预期答案和操作计划只用于本机核验。

真实采集与修复专项的请求检查限定 OpenAI 官方端点。网页设置中的兼容服务用于交互实验，不会自动加入这些付费评测的允许列表。

## 先离线

按[开发流程](../../docs/development-workflow.md)完成构建、类型检查、单元测试与浏览器回归，再用独立批次演练采集。

```sh
pnpm eval:harness
node tests/live/run.mjs --offline trace-smoke --protocol cfg LAB
node tests/live/run.mjs --offline browser-smoke --protocol cfg --browser TEMP
node tests/live/run.mjs --offline baseline-smoke --protocol cfg --baseline G01R1 G25R1
```

`--offline` 使用固定模拟流，即使指定题号也只检验链路。`--live` 会请求真实模型，需要先获授权并确认预算。浏览器回放只访问本机，泛化与独立套件回放使用 4173 端口，使用本机 Chrome 或 Playwright Chromium。

## 批次与证据

批次名为单段路径，以英文字母或数字开头，之后可用英文字母、数字、连字符和下划线，最多 81 字符。请使用新批次名采集或补测。[路径校验](batch-paths.mjs)

| 位置 | 内容 |
| --- | --- |
| `test-results/runs/<批次>/` | 采集清单、逐题 JSON 与 NDJSON，以及独立目录中的派生报告 |
| `test-results/checks/` | 可单独保存构建、类型检查和单测日志，保留首轮失败记录与重跑结果 |
| `test-results/browser/current/` | Playwright 默认临时目录。保留浏览器回归证据时用 `--output=test-results/browser/<唯一名称>` |

读取工具也识别旧布局 `test-results/<批次>/`。迁移需整批移动。读取时拒绝新旧位置同名或大小写冲突。中断保留已有的原始材料，续跑规则见对应命令。

- NDJSON 保存请求设置、HTTP 状态、事件与回执。JSON 保存题目元数据、程序快照与回放事件。断流后先核对最后一条完整事件。生成异常时优先按本机记录的 `modelErrorKind` 判断上游故障，旧记录仍按提示文案识别。并发采集遇连接或上游异常可能停止派发，已开始的题仍保存证据。进程退出状态与实际业务成功率分别看。
- 排查多段原文时按 `round` 和 `index` 对应 NDJSON 中 `kind: output-boundary` 的 `added`、`done`。记录含项类别及 `phase`（`commentary`、`final_answer` 或 `unspecified`）。同一边界编号的两端属于同一上游输出项。断流可能只有 `added`，回放仍读取 JSON 的下游答题事件。
- 原文、截图、剪贴板与 Trace 留在本机。共享前移除标识、输入和敏感数据。采集不记录认证头。

## 评测配置与计数

真实采集读取本机密钥与登记模型，命令行覆盖仅作用于本次评测。

| 选项 | 效果 |
| --- | --- |
| `--model`、`--effort` | 主模型与强度。普通专项默认用首个模型，模型推理字段可省略 |
| `--repair-model`、`--repair-effort` | 在支持修复的采集中覆盖相应角色设置 |
| `--timeout-ms` | 单题总时限。省略时读取本机设置，两处均空时不加项目时限 |
| `--workers` | 独立并发进程数。浏览器同步采集只支持单进程 |

两个角色的推理强度均接受 `low`、`medium`、`high`、`xhigh`、`max`，上游拒绝不自动降档。按 `submissions` 计提交数，`calls` 按次统计查阅及最终生成，`generation` 保存逐轮用途、耗时和回执，`usage` 为最终生成，`repair.requests` 单独记录修复。完整合计需要所有回执，缺失部分保留未知。

支持续跑的命令以 `--resume` 和相同参数执行，只补原清单中 JSON 与 NDJSON 均不存在的槽位。指纹绑定提交、代码、依赖与工具，`tests/live/` 下的文档也会影响指纹。参数或指纹变化时启用新批次。

## 组件上下文对照

```sh
pnpm eval:harness --plan
pnpm eval:harness --live pilot
pnpm eval:harness --report pilot
```

`--plan` 只打印题目、顺序及规模。`--live` 读取[开发配置](../evaluation/config.yaml)的 `generation`，默认 `gpt-6-luna`、`max`。完整目录与按需查阅两组共 8 次提交，查阅可能增加实际请求，不发模型修复请求。仅索引组增加 4 次提交，需在预览、首次执行、续跑与报告时都加 `--with-index`。

真实执行首次使用新前缀，每组独占目录。中断后以原参数加 `--resume`。`--report` 使用原始事件与登记动作离线重算，逐题报告在 `test-results/runs/pilot-full/comparison-…/report.json`。[配对与指标解释](../../docs/model-evaluation.md#同题对照怎么看)

复核某组实际界面可运行 `node tests/live/generalization/browser.mjs pilot-lookup G06R1 G07R1 G18R1 G28R1`，换 `-full` 即复核另一组。

## 独立测试与验证

[登记题库](suite/cases.mjs)包含 15 道测试和 9 道验证。默认 C 协议、3 个并发进程，主生成与修复采用[开发配置](../evaluation/config.yaml)，均默认为 `gpt-6-luna`、`max`。修复启用方式与预算由本机设置决定，两个分组保持相同配置。

1. 先演练。离线批次不能用于冻结候选。

   ```sh
   node --test --test-concurrency=2 tests/live/suite/*.test.mjs
   node tests/live/run.mjs --offline sample-dry --suite test
   ```

2. 采集测试批次，断网回放，再汇总证据。用工具给出的 `browser-…` 目录名替换 `BROWSER_TEST` 和后文的 `BROWSER_VALIDATION`。

   ```sh
   node tests/live/run.mjs --live sample-test --suite test --workers 3
   node tests/live/generalization/browser.mjs sample-test --suite
   node tests/live/suite/report.mjs sample-test BROWSER_TEST
   ```

3. 按[故障归因](../../docs/model-evaluation.md#故障归因与恢复案例)复核测试。实现或判据变化时使用新测试批次。选定候选后，关联测试清单、工具指纹、采集和浏览器证据，并用未使用的验证批次名冻结。一个测试批次只绑定一个验证批次。

   ```sh
   node tests/live/suite/report.mjs sample-test BROWSER_TEST --freeze sample-validation
   node tests/live/run.mjs --live sample-validation --suite validation --from-test sample-test --workers 3
   node tests/live/generalization/browser.mjs sample-validation --suite
   node tests/live/suite/report.mjs sample-validation BROWSER_VALIDATION
   ```

`complete` 表示证据齐备，`metrics.functional` 给出功能通过率。验证只按[登记标准](../../docs/acceptance-criteria.md#62-独立测试与验证)计分。未取得证据的题目仍留在分母，相同原文的离线回放不增加样本。

## 真实生成基线

[30 道预登记题](../../docs/model-evaluation.md#真实评测题库)生成三轮，槽位从 `G01R1` 到 `G30R3`。采集前配置密钥、登记模型并开启自动修复，固定模型、指令、协议、时限、并发和修复预算。

```sh
node tests/live/run.mjs --live baseline-live --protocol cfg --baseline --workers 3
node tests/live/generalization/audit.mjs baseline-live
node tests/live/generalization/browser.mjs baseline-live
node tests/live/generalization/report.mjs baseline-live audit-XXX browser-XXX
```

第一条默认提交 90 次，查阅和模型修复会另发请求；在 `--baseline` 后列题号可限定槽位。不带 `--workers` 时串行。SDK 自动重试为零。报告使用审计及回放命令输出的实际目录名。提前操作由采集时的独立 QuickJS 探针记录，要求操作在上游终态前生效并保留。

对未核实的业务项，可在批次目录写 `review.json`，以槽位为键，填 `pass`（布尔值或 `null`）、`category`（`pass`、`model`、`project`、`upstream`、`automation` 或 `unverified`）和非空 `evidence`。把 `review.json` 加在报告命令末尾，保留自动结果和业务复核的区别。

## 真实专项和 A/B/C 对照

[固定题](cases.json) · [自然错误题](natural.json) · [动态界面题](dynamic.json) · [基础组件题](foundations.json) · [咖啡节工作台](festival.json)

普通专项用于首次生成，要求关闭模型修复；`--natural` 要求启用，允许按预算追加修复请求。各题一次独立提交，与 90 次基线分开统计。

```sh
node tests/live/run.mjs --live sample-live --protocol cfg LAB BAR TABLE
node tests/live/run.mjs --live dynamic-live --protocol cfg --natural DYNORDER DYNTASK DYNFILTER
node tests/live/run.mjs --live foundations-live --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART
node tests/live/generalization/browser.mjs foundations-live --foundations
```

A（`legacy`）混排 Markdown、JavaScript 与 JSX，B（`json`）使用 JSON Schema 包络，C（`cfg`）使用带 Lark 文法的 `render_ui` 工具。以下对照固定模型、题序、代码、目录和时限，浏览器与采集器消费同一条流：

```sh
node tests/live/run.mjs --live sample-c --protocol cfg --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-a --protocol legacy --browser TEMP FILTER LAB
node tests/live/run.mjs --live sample-b --protocol json --browser TEMP FILTER LAB
node tests/live/compare.mjs sample-c sample-a sample-b
```

只比较一个题号时，三组只采同一题，并在末行加 `--case TEMP`、`--case FILTER` 或 `--case LAB`。在 `<题号>-<协议>/report.json` 核对版本、指纹、包络、编译、交互与用量。`firstInput` 为首轮输入，`answerInput` 和 `answerOutput` 为最终生成，`totalInput` 和 `totalOutput` 合计查阅、最终生成和修复，`receipts` 给出回执数。用 `generationProbe` 和 `retention` 判断提前操作是否在终态前生效并保留。

## 受控修复

脚本使用合成原文。先跑模拟请求；真实复核时将 `--offline` 改为 `--live` 并换新批次，按下表核对预算。`--reference`、属性、页签和局部单元专项要求本机启用修复。各脚本仅请求局部修复，主生成请求为零。

| 脚本 | 用途 | 真实请求上限 |
| --- | --- | ---: |
| [repair.mjs](repair.mjs) | 残缺换算与标签。加 `--reference` 后核对跨块引用、等待期间状态、后续正文与原字段 | 1 |
| [repair-properties.mjs](repair-properties.mjs) | A/B/C 的对象简写 `记忆,memory` 改为 `记忆:memory`，核对精确 JSON、原绑定和等待期间的状态 | 3 |
| [repair-option.mjs](repair-option.mjs) | A 协议固定初值 `rate` 与中文页签冲突，核对选项、重置和独立控件 | 1 |
| [repair-units.mjs](repair-units.mjs) | A/B/C 的局部 JSX 与计算单元，按下列题号指定 | 每题 3 |

```sh
node tests/live/repair.mjs --offline repair-smoke
node tests/live/repair.mjs --offline reference-smoke --reference
node tests/live/repair-properties.mjs --offline properties-smoke
node tests/live/repair-option.mjs --offline option-smoke
node tests/live/repair-units.mjs --offline units-smoke
```

查看 `report.json` 与对应的 NDJSON。比较授权范围、建议、拒绝或生效、实际操作、严格重编和状态保留。离线回执取自模拟。真实生成中的修复另用 `--natural` 采集，核对 `repair.requests`、`repair.decisions` 和 `committedRepairs`。[修复故障判读](../../docs/model-evaluation.md#有诊断但没有模型修复)

### 局部 JSX 与计算单元修复

| 题号 | 验证范围 |
| --- | --- |
| `TOOLTIP OWNER STEPPER`（默认） | 保留具名图标及提示、负责人绑定、数量上限与独立输入 |
| `TOOLTIP_UNLABELED CHECKBOX PACKING` | 装饰图标可恢复、独立布尔状态可切换、完整计算声明保留依赖 |
| `SCALE SWITCH_INVERSE SELECT_DERIVED` | 双向换算、开关互斥、选项回退；核对 `scope.fixedProps` |
| `SIZE_MODE` | 16、22 两档字号、开关与等待期间的备注 |

例如 `node tests/live/repair-units.mjs --offline derived-smoke SCALE SWITCH_INVERSE SELECT_DERIVED`。QuickJS 用实际事件和业务读数验证候选，再用有效源码严格重编和重复操作；Tooltip 浮层、悬停和聚焦另交浏览器验收。

## 独立离线复核

```sh
node tests/live/recompile.mjs sample-live LAB BAR TABLE
node tests/live/replay.mjs sample-live LAB BAR TABLE
node tests/live/rebuild-view.mjs sample-live rebuilt-view LAB
node tests/live/replay.mjs rebuilt-view LAB
```

`recompile.mjs` 用原始增量和估计的到达节奏检查当前编译器、QuickJS 和快照，读取 `prefixOnly`、`sameProgram`、诊断与运行拒绝。`replay.mjs` 复用保存的快照另存 `browser-replay-…`，记录原文对照、读数、截图与 Trace。原文完整且无需修复时可用 `rebuild-view.mjs` 生成独立的重建批次。以上均不重算首次真实耗时。用实际批次名及题号替换示例。[故障归因](../../docs/model-evaluation.md#故障归因与恢复案例)

LAB 回放以实际输出判断交互。任务数 110 时核对费用 18.48 美元、耗时 82.5 分钟；选一项应显示 1/4 和 25%。报告 `checks` 中 `true` 为通过、`false` 为不符、`null` 为证据不足。`attempts`、`observations.lab` 和 `steps` 可追溯定位、读数与剪贴板写入。

## 离线性能对照

```powershell
node tests/live/benchmark-stream.mjs
node tests/live/benchmark-subtrees.mjs
node tests/live/benchmark-views.mjs
pnpm test:e2e tests/e2e/stream-performance.spec.ts --workers=1 --output=test-results/browser/local-perf
$env:IUI_BENCH_WORKER='1'
try { pnpm test packages/runtime/src/worker-boundary.test.ts --silent=false } finally { Remove-Item Env:IUI_BENCH_WORKER }
node tests/live/measure-instructions.mjs
```

- 流脚本比较本机 SSE 字节、首份快照与日志写入。可加 `--journal-only` 单测日志。
- 大容器脚本比较同一份界面在不同协议下的分片、提前操作、终态与回放。默认 400 项，快速复核可用 `--children 8`。
- 动态视图基准测 QuickJS 更新，Worker 基准测宿主复核。浏览器用例比较输入到数值更新及第二个动画帧，后者近似一次绘制机会。
- 指令测量比较首轮索引、完整紧凑版和展开版的 UTF-8 字节、UTF-16 长度与摘要。已安装 Python、tiktoken 与 `o200k_base` 分词表时可加 `--tokens`；首次加载分词表可能访问网络。这里只测 `instructions`，真实用量以 API 回执为准。
