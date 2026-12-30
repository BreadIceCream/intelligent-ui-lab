# <img src="apps/client/src/lab-mark.svg" width="36" height="36" align="center" alt=""> Intelligent UI Lab

Intelligent UI Lab 是一个面向生成式交互界面的 Web 实验平台，参考 [OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)，探索如何将模型的流式回答转换成可直接操作的界面。

项目以可扩展的基础组件、服务端增量编译和客户端隔离运行时为核心，支持在回答生成期间交互、保留用户状态，并通过原文对照、诊断和离线回放评估真实模型的表现。

[快速开始](#快速开始) · [试用页面](#试用页面) · [接入真实模型](#接入真实模型) · [运行检查](#运行检查) · [开发文档](#开发文档)

![真实模型生成的 Agent Evaluation Lab。中间展示实验配置、解决率、预计成功数、费用和耗时，右侧展开「模型响应」以对照原始代码。](assets/model-experiment.png)

## 快速开始

在仓库根目录使用 Node.js 24 和 [pnpm 11.22.0](package.json)。安装依赖后，内置模拟场景都可以离线运行，无需 API 密钥。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开[首页](http://localhost:5173/)，默认进入离线模型实验。选择 **给例会改期**，按 `Enter` 发送。工作步骤出现后，点击「执行下一步」，观察判断依据与草稿怎样变化。点击右上角的侧栏图标，在「运行记录」顶部查看界面版本和操作结果，展开「运行时序」可逐步查看变化。这个示例使用模拟数据，不会访问邮箱或日历。

离线菜单分为「正常示例」和「异常处理」。七个场景都预填了可编辑的问题，可以直接发送。模拟回答仅由场景决定，改写问题不会改变固定输出。点击左上角的侧栏按钮打开目录。各页面共用这份目录，左下角的齿轮打开模型设置，旁边的按钮切换明暗主题。

Vite 同时提供网页和同源 API。若 5173 已占用，请使用终端显示的端口。`pnpm build` 只生成客户端静态文件，模型实验和流式回放还需要[服务端中间件](apps/server/README.md)。

## 试用页面

| 页面 | 试一次 | 如何核对 |
| --- | --- | --- |
| [流式回放](http://localhost:5173/#stream) | 保持「温度换算」和「按阶段」，开始回放。暂停时调到 30°C，再点「继续」 | 华氏读数首次出现即为 86°F，滑块仍在 30°C |
| [组件库](http://localhost:5173/#components) | 查看 56 种组件的默认与自定义预设，选择「食谱配方」 | 从 3 份调到 6 份，普通面粉从 150 克变为 300 克 |
| [实验评估](http://localhost:5173/#lab) | 把「测试任务数量」从 100 调到 110，在右上角打开检查器查看程序快照和事件，再复制摘要 | 成本从 `16.80` 变为 `18.48` 美元，复制内容同步变化 |
| [山野咖啡节运营工作台](http://localhost:5173/#coffee-festival) | 点「增加 5 位报名」，切换票种或模式，复制活动摘要与筹备清单 | 体验票下人数从 68 变为 73，预计收入从 2,584 元升至 2,774 元，占预算的 87% |
| [程序回放](http://localhost:5173/#runtime) | 逐版检查状态、计算和事件 | 无效更新保留最后一次成功的界面 |
| [模型实验](http://localhost:5173/#model) | 在输入框内选择来源、场景或用例、输出协议。用 `Shift+Enter` 换行 | 每次提交独立运行，后续内容沿用本轮已修改的值 |

## 接入真实模型

1. 展开左侧目录，点击左下角的 **设置**。输入 OpenAI API 密钥，逐行添加可用模型的 ID。首次使用也可以点「导入旧设置」迁移本项目已有的 `.env`。
2. 点击模型旁的「测试连通」检查访问权限。结果在按钮内显示，等待时也可继续编辑或保存。连通检查只读取模型信息，实际生成还需支持 Responses 和所选协议。
3. 选择「真实模式」，打开输入框里的模型菜单。点击浮层里显示强度和模型名的按钮切换模型。推理强度可以沿用默认值，也可用滑杆选择 `low`、`medium`、`high`、`xhigh` 或 `max`。自定义问题从空白开始，也可从入门、进阶、综合三组的 18 道公开题中选择并编辑。咖啡节工作台位于「综合」组。按 `Enter` 提交，`Shift+Enter` 换行。

> [!IMPORTANT]
> 真实模式按实际请求计费。一条回答可能先分批查阅组件文档，再生成正文。自动修复默认关闭，开启后可独立选择修复模型、推理强度和额外请求预算。保存的密钥由本机服务保管，浏览器只显示固定圆点。旧文件不会自动删除。保管方式、模型选择和可选限额见[模型配置](apps/server/README.md#模型配置)。

协议菜单固定按 **A · 现有 Markdown**、**B · Structured Outputs**、**C · Custom Tools + CFG** 排列。默认选中 C，通过文法约束外层内容块。三条路径共用编译器、组件目录和运行时。[对照三种写法](packages/parser/README.md)

系统会先处理能确定修法的问题。启用[局部修复](apps/server/README.md#局部修复)后，其余能独立定位且符合权限、隐私和预算限制的问题，可在主回答继续生成时交给模型。模型只能提出修改。客户端按[最小权限](docs/architecture.md#局部修复的职责边界)隔离试算，验证新增控件的写入与可见结果。验证失败时保留上一个可用界面和用户输入。

### 排查一次回答

查询文档时，回答上方显示「正在查阅组件」。点击「已查阅 N 个组件」可按主题查看本题查过的组件名。

打开右侧栏，在「源码」中对照原文和渲染结果。原文默认保留长行，可横向滚动或点击「折行」。有修复时，可以查看「有效源码」和「修复记录」。在「运行记录」中对照组件查阅、主生成与修复的 Token 用量，展开运行时序查看逐次回执。修复可与主生成并行，「额外等待」只计主生成结束后仍等待修复请求的时间。点按字段名查看[计时说明](docs/model-evaluation.md#页面检查器与本地回放)。展开「修复决策」可查看未发起请求、模型放弃或校验未通过的原因。旧回放可能缺少详细原因。点击位置可回到原文。

两种导出都优先打开系统保存窗口。若浏览器未提供文件选择功能，文件位置由浏览器下载设置决定。

- 汇报运行情况时，选择「导出脱敏摘要」。
- 要复查输入和状态变化，生成结束后选择「导出本地回放」，在按钮上方确认保存。通过输入框左侧的文件按钮导入。回放直接显示在回答区，关闭后恢复原实验。文件包含源码和用户输入，请仅在受控环境保管。
- 使用[专项采集工具](tests/live/README.md)时，逐题记录保存在 `test-results/runs/<批次名>/`。网页实验只在内存里保留本轮记录，切换实验前请先导出。

## 工作原理

1. **Shared** 定义组件字段、默认行为、程序快照和事件契约。模型指令与[组件参考](docs/component-reference.md)读取同一份元数据。
2. **Server** 先提供按用途分组的组件索引。模型可直接回答，或先按需查阅详细契约。服务端逐块解析最终回答，借助 Babel 分析代码，将组件、状态和事件绑定编译成程序快照，通过 SSE 发布。
3. **Client** 在 Worker 内用 QuickJS WASM 执行同步计算。React 渲染通过校验的组件树，按稳定键保留用户正在编辑的控件。计算或校验失败时，上一版仍可操作。

项目以单条回答为状态边界，没有跨轮记忆。图片使用内置资源，图标支持受限的自绘 SVG 路径。模型脚本不能直接操作宿主页面或联网。当前服务面向本机实验，尚未覆盖生产部署所需的认证与容量验证。

## 运行检查

先运行 `pnpm eval:harness`，快速核对组件契约、沙箱、交互、恢复和流式状态。无需密钥。`pnpm eval:harness --plan` 可以预览[组件上下文对照](docs/model-evaluation.md#两层工程评测)的题目和规模，不会发出真实请求。

```sh
pnpm typecheck
pnpm test --maxWorkers=2
pnpm build
node --test tests/harness/*.test.mjs tests/live/*.test.mjs tests/live/generalization/*.test.mjs tests/evaluation/config.test.mjs
```

端到端测试使用独立的 `127.0.0.1:4173` 服务。Windows 在默认位置检测到 Chrome 时可直接使用，否则先安装 Chromium。

```sh
pnpm exec playwright install chromium
pnpm test:e2e --workers=2
node --test --test-concurrency=1 tests/live/suite/*.test.mjs
```

以上检查不调用真实模型。要留存本次浏览器结果，请使用[独立输出目录](docs/development-workflow.md)。

## 开发文档

| 目标 | 入口 |
| --- | --- |
| 理解职责和技术取舍 | [架构](docs/architecture.md) · [服务端](apps/server/README.md) · [编译器](packages/compiler/README.md) |
| 组合与扩展组件 | [选型与视觉规范](docs/component-inventory.md) · [组件属性](docs/component-reference.md) · [样本](fixtures/README.md) |
| 理解动态列表和状态 | [运行时与动态视图](packages/runtime/README.md#动态视图与结构化状态) |
| 实施和验收变更 | [开发流程](docs/development-workflow.md) · [验收标准](docs/acceptance-criteria.md) · [现行规格](openspec/specs/) |
| 复核工程效果 | [两层工程评测](docs/model-evaluation.md#两层工程评测) · [评测配置](tests/evaluation/config.yaml) |
| 复核模型表现 | [独立测试与验证](tests/live/README.md#独立测试与验证) · [评测与故障归因](docs/model-evaluation.md) · [v11 历史基线](docs/generalization-baseline.md) |
