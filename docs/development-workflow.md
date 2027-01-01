# 开发流程

从一项可观察的用户行为开始，用 OpenSpec 规定预期，按依赖顺序实施，先离线、再真实。同一变更可以分阶段实施和验证。全部任务验收后，以变更为单位同步规格、归档并提交，再开始下一个变更。

## 1. 确定范围

在仓库根目录核对 Git 状态、OpenSpec 根路径、进行中的变更和[现行规格](../openspec/specs/)。本文命令按 OpenSpec CLI 2.4.2、`spec-driven` 工作流编写。开发工具配置见 [config.yaml](../openspec/config.yaml)。

```sh
git status --short
openspec --version
openspec list --json
openspec instructions create --json
openspec list --specs
```

先明确输入、操作、预期值和失败时必须保留的内容。对照[架构职责](architecture.md#2-职责与依赖)与[验收标准](acceptance-criteria.md)确定改动范围。

| 变更对象 | 从哪里开始 | 必查项 |
| --- | --- | --- |
| 组件外观、属性、事件 | [组件选型与视觉规范](component-inventory.md)、Shared 字段 | 对照静态树和 JSX，核对生成目录、预设、渲染、修复与[属性参考](component-reference.md)。按[界面验收](acceptance-criteria.md#界面与业务结果)核对交互和显示 |
| 协议与流式发布 | Server 分块和 Shared 消息 | 三种协议的源码位置、开放容器、封口、迟到版本与中断 |
| 语言和权限 | 最小示例与 QuickJS | 区分引擎限制、项目误拒和权限拒绝，检查新增授权、资源和取消 |
| 局部修复 | [恢复与复核](architecture.md#5-恢复隔离与复核) | 复用绑定规则，用未登记错误组合核对请求资格、依赖、局部授权与实际生效 |
| 状态与渲染 | 控制器、事件和 React | 比较稳定键、旧事件、焦点、选区和回滚 |
| 查阅工具与指令 | [组件分组](../packages/protocol/src/component-groups.ts)、[查询参数](../apps/server/src/model/discovery.ts) | 直接回答、按组查询、补查与停止。检查提示清晰度、续传和逐轮用量 |
| 本机设置 | Shared 契约和配置服务 | 用临时目录和假凭据测同源限制、模型与修复参数、连通检查和保密 |
| 性能 | 固定输入和基线 | 同环境交替运行，先核对结果、事件、状态和权限等价 |

## 2. 提案与实施

已有同一目标的变更时，先阅读并更新现有产物。需要创建时，使用 `$openspec-propose` 或下面的 CLI 路径。示例使用 PowerShell，变更名请替换为实际工作项。

```powershell
$change = 'improve-keyboard-navigation'
openspec new change $change
openspec status --change $change
openspec instructions proposal --change $change
```

按状态输出的依赖关系读取 `proposal`、`specs`、`design` 和 `tasks` 的指引。每次写完产物再查状态。变更名使用英文 kebab-case，正文用简体中文，保留结构标题和规范关键字。

纯文档或工具维护若不改变规格行为，可在变更的 `.openspec.yaml` 中设置 `skip_specs: true`，说明原因并核实 `specs` 状态为 `skipped`。只要行为发生变化，就要记录相应的规格增量。

| 文件 | 要回答的问题 |
| --- | --- |
| `proposal.md` | 为什么需要这项变化？新增或修改哪些能力？哪些内容留到以后？ |
| `specs/<capability>/spec.md` | 用户或调用方能观察到什么？每条需求用 SHALL 或 MUST 表述，配套 WHEN/THEN 场景 |
| `design.md` | 本次影响 Server、Shared、Client 中的哪些模块？输入如何到达输出？谁拥有状态？失败时保留什么？有哪些兼容性和权限影响？ |
| `tasks.md` | 先写哪个测试，随后改哪些模块，如何验证并记录结果？ |
| `acceptance-checklist.md` | 用什么输入、交互和反例逐项验收？ |
| `verification.md` | 如何复核、实测结果与预期有何差异、哪些项目仍未验证？ |

提案变化时，使用 `$openspec-update-change` 同步相关产物。确认实施范围后，使用 `$openspec-apply-change` 或按 CLI 指引执行。

```powershell
openspec status --change $change
openspec validate $change --type change --strict
openspec instructions apply --change $change
```

跨端变更按 Shared 契约、两端实现、集成测试推进。可将不重叠的实现和验收分给子代理，明确文件边界、公共接口和证据。主负责人核对最终差异和测试结果，通过对应检查后才勾选任务。

## 3. 先离线验证，再按需实测

### 离线检查

改动前先记录要改善的行为和不能牺牲的结果。使用 `pnpm eval:harness` 运行[第一层工程回归](model-evaluation.md#两层工程评测)。改动恢复、流式或运行时机制时，先重用相同输入比较行为，避免将模型重新生成的差异计入工程收益。

使用[根目录说明](../README.md#运行检查)准备 Node、pnpm 和浏览器。根目录的检查命令不调用真实模型。Playwright 要求本机 4173 端口可用。默认的 `test-results/browser/current/` 会在下次执行时清空。先运行类型检查、单元测试、构建和 Node 测试，再运行浏览器测试。需要留证时用未占用的子目录，避免把 `--output` 指向结果根目录或采集批次。

```powershell
$run = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
pnpm test:e2e --workers=2 --output="test-results/browser/$change-$run"
```

修改组件时，先验证单项，再检查组合。食谱从 3 份调到 6 份时，七种用量应一起翻倍。只有事件计数增加而用量不变，验收失败。[派生文件](../fixtures/README.md#维护与验证)由测试核对。只有预期产物确实改变时才重新生成并审阅差异。

### 交互与恢复

先按[温度转换器](acceptance-criteria.md#2-核心端到端用例温度转换器)验证提前操作。涉及动态列表时补充编辑、换序、删除与旧事件重放。涉及修复时，复现相同输入，核对最后可用界面、修复前后的独立读数及[权限反例](acceptance-criteria.md#4-安全与异常恢复)。引擎执行成功而完整链路失败时，沿解析、编译、授权、运行和渲染逐层定位。

### 真实模型与性能

改动模型能看到的上下文时，先运行 `pnpm eval:harness --plan` 核对题目与规模。离线通过且获得调用授权后，再执行[同题对照](../tests/live/README.md#组件上下文对照)。按[验收标准](acceptance-criteria.md#6-真实模型与泛化评测)决定是否扩大样本。仅用开发题调试，[独立验证](../tests/live/README.md#独立测试与验证)前冻结代码、指令、判据和证据。

固定输入编译用 `pnpm test fixtures/compile-benchmark.test.ts --silent=false`。传输、运行时和浏览器按[离线性能工具](../tests/live/README.md#离线性能对照)单独测量，统一[计时边界](acceptance-criteria.md#5-性能与测量方法)，记录负载条件与版本。

### 留存和排查

- 采集工具按批次保存问答与诊断，浏览器回归使用单独的输出目录。命名规则和覆盖行为见[批次与证据](../tests/live/README.md#批次与证据)。
- 复核时保留首轮失败、原始增量、用量与复测结果。共享报告写明版本、题号、复现条件、预期与实测差异。需要复现输入时，提供能触发相同行为的合成样例。原始日志、截图和 Trace 留在本机。
- 同一原文先检查上游终态，再检查分块、编译、程序提交和浏览器。输入框可能立即回显，判断业务结果要等待独立读数。若操作未真正执行，标为未验证并保留现场。按[故障归因](model-evaluation.md#故障归因与恢复案例)区分上游、模型、项目、工具和题意的问题。

## 4. 复核、归档与提交

1. 核对新增文件、`git diff` 和验收清单。失败时先验证原因，不降低门槛或删除断言。只有能证明测试本身错误时才修正测试，保留首轮结果与复测依据。
2. 在 `verification.md` 写明环境、样本、命令、结果、失败和未覆盖项。禁止提交凭据、原始对话、浏览器追踪和临时结果。
3. 检查对外契约、职责和文档是否一致。依次运行 `openspec validate $change --strict` 和 `openspec instructions archive --change $change --json`，使用 `$openspec-archive-change`，或在确认差异后运行 `openspec archive $change` 同步规格并归档。已有规格增量时先审阅合并，核对未变场景保留且主规格不含增量标题。无增量时核对跳过原因和主规格未变。
4. 运行 `openspec validate --all --strict`、`openspec list --json` 和 `git diff --check`。用 `git diff --cached --check` 和 `git diff --cached --stat` 核对暂存内容。将该变更的实现、测试、文档、主规格和归档一起提交，保留其他工作的未提交改动。

历史设计与证据见[归档变更](../openspec/changes/archive/)。单项变更归档不能替代 [L3 综合验收](acceptance-criteria.md#1-如何判定通过)。
