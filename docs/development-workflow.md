# 开发流程

从一项可观察的用户行为开始，用 OpenSpec 规定预期，按依赖顺序实施，先离线、再真实。涉及多个阶段时，每阶段单独验收、同步规格、归档和提交，再进入下一阶段。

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
| 组件外观 | Client 的组件和令牌 | 两套预设、浅深主题、窄屏、放大文字、键盘与指针 |
| 组件属性或事件 | Shared 元数据和校验 | 从 Shared 中声明 JSX 与静态树的差异及需要保护的文案。核对提示词、编译、动态模板、局部修复、渲染注册、预设和[属性参考](component-reference.md)，再比较指令长度 |
| 输出协议或消息 | Server 分块、Shared 消息 | A/B/C 原文位置、开放容器的稳定子树、封口复核、重复或过期快照、中断恢复 |
| JavaScript 或执行引擎 | 最小示例与真实 QuickJS | 区分工具限制、项目误拒和权限拒绝，普通运算不逐方法翻译 |
| 修复调度 | [局部修复的职责](architecture.md#5-恢复隔离与复核) | 用未登记的错误组合验证默认请求。新增排除条件须明确不能授权的范围、权限、隐私或预算依据，验证收齐后重判和独立目标不受影响 |
| 绑定与修复 | 正常编译、修复范围、候选复核 | 复用绑定规则。用同一组属性的不同排列、动态行和静态位置核对读写权限。按原文定位已修与新增故障，不能只比较数量 |
| 执行权限 | 隔离引擎与跨线程数据 | 默认不提供宿主能力。逐项说明新增授权的必要性，核对可见全局、原有回放、无关写入、取消、资源上限和后续正常操作 |
| 状态或渲染 | 控制器、事件绑定、React | 稳定键、删除后的旧事件、焦点选区、身份与失败回滚 |
| 查阅工具与提示词 | [共享分组](../packages/protocol/src/component-groups.ts)、[查询参数](../apps/server/src/model/discovery.ts) | 让同一题直接回答、按组批量查询、继续补查和主动停止。核对共享字段与例子、续传范围、耗时和逐轮用量。工具调用不能混入正文 |
| 本机模型设置 | Shared 设置契约和本机服务 | 临时用户目录、假凭据、同源限制、测试连通只查元数据、主生成与修复的推理参数分开校验，切换模型与密钥不回显。离线浏览器拦截设置和生成请求 |
| 性能 | 先固定输入和基线 | 同环境交替运行，核对状态、结果树和权限等价，再比较耗时 |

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

1. 在[流式回放](http://localhost:5173/#stream)选择温度换算，滑块出现并暂停后把 20°C 调到 30°C。继续生成，首次华氏读数应为 86°F。再验证按字符、随机块和字节切分。
2. 在带键列表中编辑一行后继续推送快照。检查输入值、焦点和选区。重排后再次编辑、删除，再重放旧事件。坏键和非法写入不得覆盖已提交内容。
3. 触发局部错误，检查独立内容仍可用。分别验证确定性修复、异步修复早于或晚于主流完成、拒绝、取消与超时。核对原始位置和最终业务值。记录查阅、最终生成与修复的独立用量、实际修复耗时和额外等待。
4. 代码在隔离引擎中直接运行成功、却在完整链路失败时，定位是解析、编译、绑定、资源预算还是渲染造成的。用原始失败输入和等价写法补回归，保持越权反例有效。

### 真实模型与性能

涉及模型可见上下文时，先用 `pnpm eval:harness --plan` 核对开发题和请求规模。对照组只改变待测变量，遵循[第二层的计分边界](acceptance-criteria.md#63-两层工程评测)。已能确认的硬性失败优先排查。只有需要判断改动能否推广时，才扩大样本或启动独立验证。

离线通过且真实请求已获授权后，按[模型评测](model-evaluation.md)执行。使用[独立套件](../tests/live/README.md#独立测试与验证)时，先完成测试和同源复核，再冻结候选并单独验证。只用测试集做归因和改进，验证集仅按预登记标准评分。显式指定协议，固定题目、主生成与修复各自的模型、推理强度及预算，核对实际发出的参数。记录题目提交数、查阅、最终生成、额外修复请求数及各自用量，留存原文增量、程序版本、服务端诊断、隔离执行和浏览器交互，优先用同一份原文排查故障。独立新生成、固定问题的真实修复、原文重编、浏览器回放分别计分。若同一输入能复现项目偏离契约，先留失败用例再修复。偶发模型错误按已有规则处理并保留证据，评估共性或高影响风险后再考虑改动。

用 `pnpm test fixtures/compile-benchmark.test.ts --silent=false` 测量固定输入编译。按[离线性能对照](../tests/live/README.md#离线性能对照)分别测量传输、运行时和浏览器。独立运行性能测试，保留样本、负载条件、提交版本与工作区差异。按[性能验收](acceptance-criteria.md#5-性能与测量方法)标清各指标起止点，核对每次操作后的结果。

### 留存和排查

- 采集工具按批次保存问答与诊断，浏览器回归使用单独的输出目录。命名规则和覆盖行为见[批次与证据](../tests/live/README.md#批次与证据)。
- 复核时保留首轮失败、原始增量、用量与复测结果。共享报告写明版本、题号、复现条件、预期与实测差异。需要复现输入时，提供能触发相同行为的合成样例。原始日志、截图和 Trace 留在本机。
- 同一原文先检查上游终态，再检查分块、编译、程序提交和浏览器。输入框可能立即回显，判断业务结果要等待独立读数。若操作未真正执行，标为未验证并保留现场。按[故障归因](model-evaluation.md#故障归因与恢复案例)区分上游、模型、项目、工具和题意的问题。

## 4. 复核、归档与提交

1. 核对新增文件、`git diff` 和验收清单。失败时先验证原因，不降低门槛或删除断言。只有能证明测试本身错误时才修正测试，保留首轮结果与复测依据。
2. 在 `verification.md` 写明环境、样本、命令、结果、失败和未覆盖项。禁止提交凭据、原始对话、浏览器追踪和临时结果。
3. 检查对外契约、职责和文档是否一致。依次运行 `openspec validate $change --strict` 和 `openspec instructions archive --change $change --json`，按 `$openspec-archive-change` 指引同步规格并归档。已有规格增量时先审阅合并，核对未变场景保留且主规格不含增量标题。无增量时核对跳过原因和主规格未变。
4. 运行 `openspec validate --all --strict`、`openspec list --json` 和 `git diff --check`。检查暂存范围，按阶段提交并核对工作区。

历史设计与证据见[归档变更](../openspec/changes/archive/)。单项变更归档不能替代 [L3 综合验收](acceptance-criteria.md#1-如何判定通过)。
