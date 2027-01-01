<h1 align="center"><img src="apps/client/src/lab-mark.svg" width="40" height="40" align="top" alt=""> Intelligent UI Lab</h1>

<p align="center">
  从模型输出到交互式界面<br>
  <a href="#快速开始">快速开始</a> · <a href="#离线模式">离线模式</a> · <a href="#真实模式">真实模式</a> · <a href="#工作原理">工作原理</a> · <a href="#开发文档">开发文档</a> · <a href="LICENSE">MIT</a>
</p>

Intelligent UI Lab 是一个以学习为目的的开源项目。我们参考 OpenAI 的工程文章 [How we built Intelligent UI](https://openai.com/index/how-we-built-intelligent-ui/)，从基础组件、编译器到浏览器运行时，独立复刻 Intelligent UI 的核心功能。

模型用 Markdown、JavaScript 和 JSX 组织回答，浏览器逐步渲染界面。**回答还在生成时，你就能操作已经出现的控件。** 后续出现的图表、数值和列表会沿用你的最新输入。

![左侧是组件目录，中间的山野咖啡节工作台显示 68 人报名、预计收入 2,584 元，右侧是本次生成的运行记录。](assets/model-experiment.png)

*图为 `gpt-6.1-terra` 在高推理强度（`high`）下使用「C · Custom Tools + CFG」生成的「山野咖啡节运营工作台」。可在[真实模式](#真实模式)下选择同名用例，实际结果会随生成而变化。*

## 快速开始

准备 Git、Node.js 24 和 [pnpm 11.22.0](package.json)。启动项目和体验离线模式都无需 API 密钥。

```sh
git clone https://github.com/BreadIceCream/intelligent-ui-lab.git
cd intelligent-ui-lab
pnpm install --frozen-lockfile
pnpm dev
```

打开 [localhost:5173](http://localhost:5173/) 预览。若端口被占用，请使用终端显示的地址。

首页是「模型实验」。在输入框底部切换回答来源。点击左上角展开目录，可搜索组件、进入其他页面，或在左下角打开「设置」。

| 入口 | 可以做什么 |
| --- | --- |
| [模型实验](http://localhost:5173/#model) | 用[离线模式](#离线模式)体验固定场景，或在[真实模式](#真实模式)下让模型根据你的问题生成界面。 |
| [程序回放](http://localhost:5173/#runtime) | 逐步应用程序快照，观察状态如何更新，以及哪些更新会被拒绝。 |
| [流式回放](http://localhost:5173/#stream) | 分阶段播放模型回答，暂停时操作控件，再继续查看后续结果。 |
| 组合示例 | 在[山野咖啡节运营工作台](http://localhost:5173/#coffee-festival)调整报名人数，或在[实验评估](http://localhost:5173/#lab)修改任务量，观察多个组件如何联动。 |
| [组件库](http://localhost:5173/#components) | 浏览 56 种基础组件，对比默认样式与自定义样式。 |

## 离线模式

首页默认选择「离线模拟」，并自动填入「温度换算」的问题。**回答由所选场景决定，修改问题不会改变输出，也不会调用模型。**

1. 按 `Enter` 发送。滑块出现后，趁回答还在生成，把温度从 20°C 拖到 30°C。
2. 观察随后出现的华氏温度。它会直接显示 **86°F**。如果没赶上，可以在[流式回放](http://localhost:5173/#stream)中选择「按阶段」，暂停时调到 30°C，再点「继续」。
3. 打开右上角的「运行记录」，再次拖动滑块，查看状态版本和本地操作次数的变化。

「模拟场景」中还有[其他示例](docs/model-evaluation.md#离线复现)。试试「异常处理」下的「中途断流」，看看生成中断后，已显示的滑块还能不能用。

## 真实模式

1. 打开左下角的「设置」。使用 OpenAI 时将「API 根地址」留空。使用兼容服务时填写厂商提供的根地址，例如 `https://api.example.com/v1`。
2. 输入该服务的 API key 和模型 ID（例如 `gpt-6-luna`），点击「保存设置」。可先用「测试连通」检查能否读取模型信息，实际生成还取决于模型支持的功能。
3. 回到「模型实验」，切换到「真实模式」，选择模型、推理强度（默认 `high`）和[输出协议](packages/parser/README.md)（默认「C · Custom Tools + CFG」）。
4. 选择预设用例或输入自己的问题。按 `Enter` 发送，`Shift+Enter` 换行。生成失败时，可根据服务返回的错误调整设置，点击「恢复本轮问题」后再提交。

**使用 DeepSeek 官方接口时，请将输出协议切换为「A · 现有 Markdown」。** 「C · Custom Tools + CFG」需要自定义工具 `render_ui`，而 [DeepSeek Responses API](https://api-docs.deepseek.com/api/create-response/) 目前只允许名为 `apply_patch` 的自定义工具，其他名称会返回 HTTP 400。

> [!IMPORTANT]
> 只填写可信的服务地址。该服务会收到密钥和请求内容，组件查阅、生成和[模型修复](apps/server/README.md#局部修复)都可能产生费用。自动修复默认关闭。兼容服务需支持流式 Responses API、函数工具和所选输出协议。详见[模型配置与密钥存储](apps/server/README.md#模型配置)。

## 检查与回放

点击右上角打开侧栏，在「运行记录」中查看各阶段的 [Token 用量、耗时与诊断](docs/model-evaluation.md#页面检查器与本地回放)。真实模式还可以切换到「源码」，对照模型原文、有效源码和修复记录。

每次提交都是一次独立实验。切到其他页面时，当前回答会继续生成。提交新问题、刷新或关闭页面前，如需保留结果，请导出本地回放。之后可从输入框左侧导入。当前只接受第二版程序，包含第一版程序的旧回放需要重新生成。

**回放包含模型原文和操作输入，请勿公开分享。** 反馈问题时可改用「导出脱敏摘要」。

## 工作原理

| 模块 | 职责 |
| --- | --- |
| [Shared](packages/protocol/src/component-metadata.ts) | 定义组件属性、默认值和事件契约。模型查阅的说明与[组件参考](docs/component-reference.md)来自同一份元数据。 |
| [Server](apps/server/README.md) | 先发按用途分组的组件索引，按需提供详细契约。借助 Babel 将可用的回答前缀编为独立 JavaScript 程序，通过 SSE 下发程序和权限。 |
| [Client](packages/runtime/README.md) | 在 Worker 中用 QuickJS WASM 执行程序，校验返回的完整组件树并按稳定键协调更新。React 负责渲染。若更新失败，上一版界面仍可操作。 |

模型脚本不能直接访问宿主页面或联网。项目面向本机使用，未提供公网部署所需的认证与容量保障。`pnpm dev` 同时启动页面和同源 API，`pnpm build` 仅生成客户端静态文件。

## 运行检查

在 Git 克隆的仓库中运行 `pnpm eval:harness`，可快速检查组件契约、沙箱、交互、恢复和流式状态。以下检查同样无需密钥。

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
