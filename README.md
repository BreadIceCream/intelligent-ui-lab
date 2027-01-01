<h1 align="center"><img src="apps/client/src/lab-mark.svg" width="40" height="40" align="top" alt=""> Intelligent UI Lab</h1>

<p align="center">
  生成交互式回答的开源 Web 实验平台<br>
  <a href="#快速开始">快速开始</a> · <a href="#工作原理">工作原理</a> · <a href="#开发文档">开发文档</a> · <a href="LICENSE">MIT</a>
</p>

Intelligent UI Lab 参考 [OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)独立实现。模型用 Markdown、JavaScript 和 JSX 组织回答。**回答还在生成时，你就能操作已经出现的控件。** 后续图表、数值和列表会沿用最新输入。

![真实模型生成的 Agent Evaluation Lab。中间展示实验配置、解决率、预计成功数、费用和耗时，右侧展开源码以对照原始回答。](assets/model-experiment.png)

## 快速开始

准备 Git、Node.js 24 和 [pnpm 11.22.0](package.json)。**离线体验无需 API 密钥。**

```sh
git clone https://github.com/BreadIceCream/intelligent-ui-lab.git
cd intelligent-ui-lab
pnpm install --frozen-lockfile
pnpm dev
```

打开 [localhost:5173](http://localhost:5173/)。若端口已被占用，以终端显示的地址为准。

在首页直接按 `Enter` 发送「温度换算」。把滑块从 20°C 拖到 30°C，读数会从 68°F 更新到 86°F。打开右上角的「运行记录」，再拖一次，观察状态版本和本地操作次数。

离线输出由所选场景决定，修改问题不会改变回答。展开左侧目录，还可以从这些页面了解各部分如何协作。

| 想看什么 | 在本机试一试 |
| --- | --- |
| 流式生成时能否交互 | [流式回放](http://localhost:5173/#stream)中选择「温度换算」按阶段回放。暂停时调到 30°C，再继续，华氏读数首次出现就是 86°F。 |
| 组件可以怎样组合 | [组件库](http://localhost:5173/#components)提供 56 种基础组件的默认和自定义预览。在[山野咖啡节](http://localhost:5173/#coffee-festival)增加 5 位报名，观察收入与预算占比。 |
| 如何追踪一次操作 | 在[实验评估](http://localhost:5173/#lab)中调整任务数量，通过检查器查看事件和程序快照。在[程序回放](http://localhost:5173/#runtime)中观察无效更新如何被拒绝。 |

## 接入真实模型

1. 在左侧目录底部打开「设置」。使用 OpenAI 时将「API 根地址」留空。接入兼容服务时填写厂商提供的根地址（例如 `https://api.example.com/v1`），再输入该服务的密钥和模型 ID（例如 `vendor/chat`）。点击「测试连通」用当前输入的地址和密钥检查模型信息读取权限。点击「保存设置」后，新密钥才会覆盖旧值。更换地址时可核对新旧地址后继续使用原密钥。
2. 回到[模型实验](http://localhost:5173/#model)，切到「真实模式」。选择模型和推理强度，初始为 `high`。所有服务均可选择 [A、B、C 三种输出格式](packages/parser/README.md)，默认 C。若生成失败，可根据页面显示的服务错误手动调整协议，再点「恢复本轮问题」重新编辑和提交。
3. 选择预设或自己提问。`Enter` 发送，`Shift+Enter` 换行。发送后清空输入框，预设可点「恢复原文」。每次提交都是一次独立实验。切到组件示例或回放页面时，生成会继续。返回模型实验可接着操作，下一次有效提交才替换本轮。刷新或关闭标签页会清空当前实验。

> [!IMPORTANT]
> 所选服务会收到密钥和本轮请求内容，请只填写可信地址。兼容服务需支持流式 Responses API、文档查阅工具及所选协议。仅支持 Chat Completions 的服务无法直接使用。一次回答可能包含多次付费请求。模型可按需查阅组件，[模型修复](apps/server/README.md#局部修复)默认关闭。密钥由本机服务按工作副本保存，Windows 使用 DPAPI，其他平台依赖私有文件权限。详见[配置和存储](apps/server/README.md#模型配置)。

### 检查和回放回答

对话顶部保留本轮实际提交的参数。每批组件查阅均可独立展开，批号与运行时序一致。回答支持 GFM 表格、删除线和只读任务列表，长表可横向滚动。

在右侧的「源码」对照模型原文、有效源码和修复记录。在「运行记录」查看查阅、生成和修复各阶段的 [Token 用量、耗时与诊断](docs/model-evaluation.md#页面检查器与本地回放)。

分享问题时可导出脱敏摘要。要离线复现，请在下次提交前导出本地回放，再从输入框左侧导入。**回放包含原文和操作输入，请勿公开分享。**

## 工作原理

| 模块 | 职责 |
| --- | --- |
| [Shared](packages/protocol/src/component-metadata.ts) | 定义组件属性、默认值和事件契约。模型查阅的说明与[组件参考](docs/component-reference.md)来自同一份元数据。 |
| [Server](apps/server/README.md) | 先发按用途分组的组件索引，按需提供详细契约。逐块解析回答，借助 Babel 将状态、组件和事件绑定编译成程序快照，通过 SSE 下发。 |
| [Client](packages/runtime/README.md) | 在 Worker 中用 QuickJS WASM 执行计算。React 渲染通过校验的组件树，按稳定键保留用户输入。若更新失败，上一版界面仍可操作。 |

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
