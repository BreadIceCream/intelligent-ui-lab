# 开发流程

从一项可观察的用户行为开始，用 OpenSpec 规定预期，按依赖顺序实施，先离线、再真实。涉及多个阶段时，每阶段单独验收、同步规格、归档和提交，再进入下一阶段。

## 1. 确定范围

在仓库根目录核对 Git 状态、OpenSpec 根路径、进行中的变更和[现行规格](../openspec/specs/)。本文命令按 OpenSpec CLI 2.4.2、`spec-driven` 工作流编写。开发工具配置见 [config.yaml](../openspec/config.yaml)。

```sh
git status --short
openspec --version
openspec list --json
openspec list --specs
```

先明确输入、操作、预期值和失败时必须保留的内容。对照[架构职责](architecture.md#2-职责与依赖)与[验收标准](acceptance-criteria.md)确定改动范围。

| 变更对象 | 从哪里开始 | 必查项 |
| --- | --- | --- |
| 组件外观 | Client 的组件和令牌 | 两套预设、浅深主题、窄屏、放大文字、键盘与指针 |
| 组件属性或事件 | Shared 元数据和校验 | 逐组件字段和示例先核对清楚，再比较指令长度。提示词、编译、动态模板、渲染注册、预设和[属性参考](component-reference.md)一致 |
| 输出协议或消息 | Server 分块、Shared 消息 | A/B/C 原文位置、完整块、重复或过期快照、中断恢复 |
| JavaScript 或执行引擎 | 最小示例与真实 QuickJS | 区分工具限制、项目误拒和权限拒绝，普通运算不逐方法翻译 |
| 状态或渲染 | 控制器、事件绑定、React | 稳定键、删除后的旧事件、焦点选区、身份与失败回滚 |
| 性能 | 先固定输入和基线 | 同环境交替运行，核对状态、结果树和权限等价，再比较耗时 |

## 2. 提案与实施

已有同一目标的变更时，先阅读并更新现有产物。需要创建时，使用 `$openspec-propose` 或下面的 CLI 路径。示例使用 PowerShell，变更名请替换为实际工作项。

```powershell
$change = 'improve-keyboard-navigation'
openspec new change $change
openspec status --change $change
openspec instructions proposal --change $change
```

依照状态输出的依赖关系，依次读取 `proposal`、`specs`、`design` 和 `tasks` 的 instructions。变更名使用英文 kebab-case，正文用简体中文，保留结构标题和规范关键字。

| 文件 | 要回答的问题 |
| --- | --- |
| `proposal.md` | 为什么需要这项变化？新增或修改哪些能力？哪些内容留到以后？ |
| `specs/<capability>/spec.md` | 用户或调用方能观察到什么？每条需求用 SHALL 或 MUST 表述，配套 WHEN/THEN 场景 |
| `design.md` | 本次影响 Server、Shared、Client 中的哪些模块？输入如何到达输出？谁拥有状态？失败时保留什么？有哪些兼容性和权限影响？ |
| `tasks.md` | 先写哪个测试，随后改哪些模块，如何验证并记录结果？ |
| `acceptance-checklist.md` | 用什么输入、交互和反例逐项验收？ |
| `verification.md` | 实际跑了什么、结果如何、证据在哪里、还有哪些未验证？ |

提案变化时，使用 `$openspec-update-change` 同步相关产物。确认实施范围后，使用 `$openspec-apply-change` 或按 CLI 指引执行。

```powershell
openspec status --change $change
openspec validate $change --type change --strict
openspec instructions apply --change $change
```

跨端变更按 Shared 契约、两端实现、集成测试推进。可将不重叠的实现和验收分给子代理，明确文件边界、公共接口和证据。主负责人核对最终差异和测试结果，通过对应检查后才勾选任务。

## 3. 如何验证一条流式回答

### 离线优先

使用[根目录说明](../README.md#运行检查)准备 Node、pnpm 和浏览器。下面的命令不调用真实模型。Playwright 要求本机 4173 端口可用。默认的 `test-results/browser/current/` 会在下次执行时清空。需要留证时用未占用的子目录，避免把 `--output` 指向结果根目录或采集批次。

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e --workers=2 --output=test-results/browser/my-change-e2e
```

修改组件时，先验证单项，再检查组合。食谱从 3 份调到 6 份时，七种用量应一起翻倍。只有事件计数增加而用量不变，验收失败。目录生成结果由 `fixtures/component-reference.test.ts` 校验。不要为消除失败直接刷新快照。只有预期产物确实改变时才重新生成并审阅差异。

### 交互与恢复

1. 在[流式回放](http://localhost:5173/#stream)选择温度换算，滑块出现并暂停后把 20°C 调到 30°C。继续生成，首次华氏读数应为 86°F。再验证按字符、随机块和字节切分。
2. 在带键列表中编辑一行后继续推送快照。检查输入值、焦点和选区。重排后再次编辑、删除，再重放旧事件。坏键和非法写入不得覆盖已提交内容。
3. 触发局部错误，检查独立内容仍可用。分别验证确定性修复、异步修复早于或晚于主流完成、拒绝、取消与超时。核对原始位置和最终业务值。
4. 代码在隔离引擎中直接运行成功、却在完整链路失败时，定位是解析、编译、绑定、资源预算还是渲染造成的。用原始失败输入和等价写法补回归，保持越权反例有效。

### 真实模型与性能

离线通过且真实请求已获授权后，按[模型评测](model-evaluation.md)执行。显式指定协议，固定题目、模型和配置。记录原文增量、程序版本、服务端诊断、隔离执行、浏览器交互和用量，优先用同一份原文排查故障。独立新生成、原文重编、浏览器回放分别计分。

```sh
pnpm test fixtures/compile-benchmark.test.ts --silent=false
node tests/live/benchmark-views.mjs
```

第一条测量固定输入编译，第二条测量 Node 环境下列表事件至结果树提交。两者都不含浏览器绘制。完整指标定义见[性能验收](acceptance-criteria.md#5-性能与测量方法)。

分开测量[传输、记录与浏览器响应](../tests/live/README.md#离线性能对照)。性能测试单独运行，保留样本、负载条件、提交版本和工作区差异。比较延迟时同时验证每次操作后的读数，不以压缩大小推测交互耗时。

## 4. 复核、归档与提交

1. 核对新增文件、`git diff` 和验收清单。失败时先验证原因，不降低门槛或删除断言。只有能证明测试本身错误时才修正测试，保留首轮结果与复测依据。
2. 在 `verification.md` 写明环境、样本、命令、结果、失败和未覆盖项。禁止提交凭据、原始对话、浏览器追踪和临时结果。
3. 检查对外契约、职责和文档是否一致。运行 `openspec validate $change --strict`。使用 `$openspec-archive-change` 或 `openspec archive $change` 完成规格同步与归档。核对主规格保留已有场景且不含增量标题。
4. 运行 `openspec validate --all --strict`、`openspec list --json` 和 `git diff --check`。检查暂存范围，按阶段提交并核对工作区。

历史设计与证据见[归档变更](../openspec/changes/archive/)。单项变更归档不能替代 [L3 综合验收](acceptance-criteria.md#1-如何判定通过)。
