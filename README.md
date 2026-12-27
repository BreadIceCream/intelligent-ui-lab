# Intelligence UI Lab

项目目标是尽量完整复刻 Intelligent UI 的交互能力，提供高可用、可扩展的开源实现。当前以 Web 流式交互为里程碑。错误隔离、用户状态连续、资源边界与可追溯性均属于验收条件。单机测试不代表生产环境可用性保证。

这是一个用来学习流式交互界面的 Web 实验室。[组件库](http://localhost:5173/) 提供 39 个基础组件的两种预设和四个组合示例。打开[实验评估](http://localhost:5173/#lab)可调整成本、切换图表、选择日期并复制清单摘要。[程序回放](http://localhost:5173/#runtime) 用固定的完整快照演示回答逐步补全时如何保留输入。两种模式都在本地运行，无需模型密钥或业务服务。

## Phase 5 模型实验

在[模型实验](http://localhost:5173/#model)的真实模式中选择文具采购单、搬家检查表或借阅筛选，可试用[动态列表和结构化状态](docs/dynamic-views.md)。生成后可以在本地编辑、删除和重排记录。示例与实测结果见[动态界面专项](docs/model-evaluation.md)。

项目将模型给出的同步 JavaScript 保留到客户端 QuickJS 执行。服务端处理协议、权限、UI 状态和组件绑定。参见[原生回答程序设计](docs/native-runtime.md)及[编译接口](packages/compiler/README.md)。

页面默认使用 **C · Custom Tools + CFG**。文法只控制 Markdown、JavaScript、JSX 块的边界。选择 A 可对照原来的围栏混排，B 使用严格 JSON。每次提交必须指定协议，失败后不自动切换。详见[请求与示例](apps/server/README.md)和[同题实验](tests/live/README.md)。

打开 [模型实验](http://localhost:5173/#model)，默认选择「离线模拟」和「温度换算」。输入「请帮我换算温度」，点击「提交问题」。滑块出现后约有 3.2 秒可以先调到 30，随后应直接出现 86°F。也可选「野餐采购」验证 JavaScript 的数组筛选、求和和多状态回调。两份初始为 30 元，点击「再加一份」应为 45 元。其他场景有「纯文字」「拒答」「中途断流」「语法错误」。

**离线回答由所选场景决定。** 问题进入官方 SDK 的请求体，本地传输返回预设的模型事件。测试链路包含 SDK 解析、服务端编译、SSE、浏览器 Worker 和真实控件，全程无需模型密钥。这里不能验证模型对问题的理解。

### 通过 `.env` 启用真实模型

选择「真实模式」，用「测试用例」切换温度换算、库存筛选、Agent Evaluation Lab、印刷报价、多仓补货、露营电源、咖啡店点单和展会排期。选中后问题框显示可编辑原文。各题与自定义输入在本页分别保留草稿，编辑后可点「恢复原文」。展开「验收要点」查看预期结果。点击「提交问题」才会请求模型，只发送当前问题，不附带验收要点。

选择「自定义问题」时，空问题框会预览 Agent Evaluation Lab 的测试提示词，按 Tab 或点「填入示例」即可编辑。默认 100 项任务、4 路并发、均衡策略及前两项增强开启时，预期解决率为 77%，成功 77 项，成本 $16.80，耗时 75 分钟。实际生成的组件和计算结果取决于模型。

真实模式提交后，在同一条回答里对照「原始模型响应」和「渲染结果」。桌面左侧是保留空白、Markdown、JS 围栏与 JSX 的原文，可复制。右侧可以操作控件。窄屏按上下顺序排列。取消或编译失败后仍能查看收到的片段和最后可用的预览。新提交会清空两侧。原文可能包含问题中的信息，分享前请检查。

1. 在项目根目录打开 `.env`。首次克隆时从 [.env.example](.env.example) 复制一份，文件名为 `.env`。保留已有配置，不要把真实凭据写进模板。
2. 将 `IUI_ENABLE_LIVE` 改为 `1`，设置有使用权限且支持流式 Responses 的 `OPENAI_MODEL`，在 `OPENAI_API_KEY` 填入项目密钥。保存文件。
3. 在运行 `pnpm dev` 的实验室打开「模型实验」，将「回答来源」切到「真实模式」。服务端每次提交真实问题时读取配置，改动 `.env` 无需重启。改回 `IUI_ENABLE_LIVE=0` 可关闭后续真实请求。

`OPENAI_MAX_OUTPUT_TOKENS` 和 `OPENAI_TIMEOUT_MS` 可留空。留空时不向模型指定输出上限，服务端总时限默认为 120 秒。需要调整时填写正整数，超时单位为毫秒。

### 局部修复

`IUI_REPAIR_TIMEOUT_MS` 和 `IUI_REPAIR_MAX_OUTPUT_TOKENS` 均可留空。留空时不单独设置修复超时或输出上限，整条回答的总时限仍然生效。

静态视觉属性按共享规则修正，损坏的计算和依赖它的控件暂不显示。独立内容继续生成，滑块等已显示的控件可以照常使用。模型页可核对原始响应、有效源码及修复记录。

在根目录 `.env` 设置 `IUI_ENABLE_MODEL_REPAIR=1` 可启用后台模型修复。模板默认关闭。`IUI_REPAIR_MAX_REQUESTS=3` 允许每条真实回答最多增加三次付费请求，可设置为其他正整数，缺省或留空时为一次。`IUI_REPAIR_MAX_TARGETS=3` 表示每次可处理三个目标。详见 [.env.example](.env.example)。仅在能验证修改范围时尝试，当前支持受限的数值表达式和缺失的静态标签。模型建议仍可能算错，实验时请核对交互结果。

仅在本机受信环境使用，真实请求可能产生费用。不要将凭据填进问题、前端变量、文档或提交记录。详见[模型流](apps/server/src/model/README.md)、[指令维护](apps/server/src/model/prompt.md)和[评测题库](docs/model-evaluation.md)。

[基础组件参考](docs/component-reference.md) 从共享元数据生成，列出每种组件的属性、默认值、事件与可绑定范围。

## 启动预览

在项目根目录使用 Node.js 24 和 pnpm 11.22.0 运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的本地地址，默认是 [http://localhost:5173](http://localhost:5173)。按 Ctrl+C 停止预览。

默认打开松饼食谱。通过组件目录切换示例和单项预览。右上角的检查器可以查看、编辑节点树，并核对最近一次事件及事件次数。

1. **松饼食谱**　把份数从 3 调到 6。七项用量同步翻倍，面粉从 150 克变成 300 克，牛奶从 180 毫升变成 360 毫升。
2. **温度换算**　把摄氏温度调到 30，华氏温度应显示 86 °F。查看事件，确认传递的是数值。
3. **出行预算**　展开费用明细，将人数从 2 增至 3。车费、午餐和门票同时更新，总价从 336 元变成 504 元。
4. **基础组件**　在目录里搜索 `Select`，打开“研磨粗细”菜单。用方向键移动高亮，按 Escape 取消，或按 Enter 提交。选中项旁的勾选标记与检查器中的事件可用来核对结果。
5. **对照外观**　搜索 `Disclosure`，切换“默认”和“自定义”，分别展开查看标题层级、边框与间距。打开检查器可在 `props` 中将 `size` 改为 `"sm"`，应用即可查看小尺寸效果。另可搜索 `Slider`，对比按一次方向右键时默认的 92 → 93 和自定义的 92 → 96。
6. **编辑与恢复**　在温度样本的节点树中将滑块 `value` 改为 101，应用后查看诊断与保留的有效界面。改回 30 即可恢复。还原将恢复当前预设，切换到另一组件会打开其默认预设。切换与还原都会清空临时输入和事件，未应用的草稿需要确认后才会丢弃。

图片仅允许使用项目内登记的资源。打开 `Image` 后，在检查器中把 `asset` 从 `coast` 改成 `alpine`，即可更换插图。可选的宽高比为 `16:9`、`4:3` 和 `1:1`。

节点字段与事件约定见[样本说明](fixtures/README.md)。共享校验入口在 `packages/protocol`，React 注册表在 `packages/renderer-react`，组件及视觉样式在 `packages/components` 和 `packages/design-system`。

## Phase 4 流式回放

运行 `pnpm dev` 后打开 [流式回放](http://localhost:5173/#stream)。点击「开始回放」，暂停时将滑块从 20 调至 30，点击「继续」。结果首次出现应为 86°F，结束后依然可以调节。切换切分方式，观察消息版本与已有控件。固定源文通过真实的本地 HTTP 传输，开发和 preview 使用同一套 [Server](apps/server/README.md)。

在错误恢复场景中，第一次继续会出现编译诊断。此时调至 35，再次继续，检查错误候选被拒绝且修复后得到 95°F。切换到中断场景可核对保留的滑块。浏览器回归运行 `pnpm test:e2e tests/e2e/stream-replay.spec.ts --workers=2`。

## 编写交互回答

模型源文使用 Markdown、带 `live` 标记的 JavaScript 代码块和直接书写的 JSX。[温度换算示例](packages/compiler/README.md) 展示 `useState`、受控输入和按钮回调。普通代码围栏只展示示例。旧 `iui` 源文需要迁移，原有 v1 程序快照仍可回放。

## Phase 3 源文编译

从 [温度与配料源文](fixtures/source.ts) 开始，按[语法说明](packages/parser/README.md)修改样本。运行 `pnpm test fixtures/source.test.ts` 核对四种切分、真实 QuickJS 联动与修复，再用 `pnpm test fixtures/compile-benchmark.test.ts --reporter=verbose --silent=false` 单独测量编译 P95。接口和限制见[编译器说明](packages/compiler/README.md)。

## Phase 2 程序回放

从组件目录点击「程序回放」，或直接打开 [/#runtime](http://localhost:5173/#runtime)。切换场景会重新开始，回到组件库仍可继续编辑原来的草稿。回放只在当前页面内保存状态。

| 场景 | 操作 | 观察重点 |
| --- | --- | --- |
| 温度换算 | 依次推进到 V2，先把 20°C 拖到 30°C，再推进到 V3、V4 | V3 的初值刻意改成了 5，当前温度仍应是 30。V3 只计算，V4 首次显示 86°F。最后一个版本仍可交互 |
| 咖啡采购 | 数量设为 3，打开配件并选择冷萃套装。用「2 秒后推进」在输入框内选中文字后等待 | 当前金额为 198 元。新增的优惠将它改为 189 元，输入框保留焦点和选区 |
| 双回答 | 让 A 和 B 都显示滑块，只修改 A，然后重置 A | 两边的状态名和节点标识相同，B 独立保留自己的版本和输入 |
| 失败恢复 | 将温度改为 30°C，提交有问题的下一版。出错后继续调到 35°C，再推进至修正版 | 错误候选没有替换原界面。相同版本号修正后可提交，结果为 95°F |

「快照检查器」可载入当前或下一版，编辑 `程序快照 JSON` 后提交候选。要复现首次输入错误，可选择「从空回答提交」，此操作会先重置该回答。手动输入只使用模拟数据，不填入真实凭据。

计算由每条回答专用的 Web Worker 在 QuickJS WASM 内执行。宿主只发布经校验的状态与组件树，不能在脚本中直接访问宿主 DOM 或请求网络。详见[运行时说明](packages/runtime/README.md)与[回放样本](fixtures/runtime.ts)。目前没有连接真实 Server、源文本流和模型。

## 运行检查

```sh
pnpm typecheck
pnpm build
pnpm test
pnpm test:e2e
```

浏览器测试会独立启动本地预览，请保留 `127.0.0.1:4173` 端口。Windows 若已在默认的 Program Files 目录安装 Chrome，测试直接使用该浏览器。其他环境首次运行前请执行 `pnpm exec playwright install chromium`。截图和失败跟踪保存在 `test-results/e2e/`，下次运行时会刷新。

## 项目文档

- [架构设计](docs/architecture.md)
- [组件选型调研与目录](docs/component-inventory.md)
- [逐图拆解与默认设计](docs/visual-primitives.md)
- [39 种组件的自定义属性与默认值](docs/component-reference.md)
- [开发流程](docs/development-workflow.md)
- [验收标准](docs/acceptance-criteria.md)
