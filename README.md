# <img src="apps/client/src/lab-mark.svg" width="36" height="36" align="center" alt=""> Intelligent UI Lab

Intelligent UI Lab 是一个开源的 Web 实验平台，参考 [OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)独立实现。模型可以用 Markdown、JSX 和 JavaScript 生成交互式回答。用户在生成途中就能操作已经就绪的控件，后续内容会沿用最新输入。

项目提供 56 种可组合的基础组件、服务端增量编译器和隔离的客户端运行时，支持对照模型原文、检查局部修复和离线回放。适合在本机研究与验证生成式界面。

[快速开始](#快速开始) · [试用页面](#试用页面) · [接入真实模型](#接入真实模型) · [运行检查](#运行检查) · [开发文档](#开发文档)

![真实模型生成的 Agent Evaluation Lab。中间展示实验配置、解决率、预计成功数、费用和耗时，右侧展开源码以对照原始回答。](assets/model-experiment.png)

## 快速开始

准备 Git、Node.js 24 和 [pnpm 11.22.0](package.json)。内置离线场景无需 API 密钥。

```sh
git clone https://github.com/BreadIceCream/intelligent-ui-lab.git
cd intelligent-ui-lab
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://localhost:5173](http://localhost:5173/)，若端口被占用，以终端显示的地址为准。

1. 首页保留「离线模拟」和「温度换算」，按 `Enter` 发送。将滑块从 20°C 拖到 30°C，确认读数从 68°F 变为 86°F。
2. 点击右上角的「打开运行记录」，拖动滑块，观察「状态版本」和「本地操作」如何变化。
3. 展开左上角目录，打开「流式回放」。在换算结果出现**之前**试一次相同操作。

离线模式按所选场景返回固定内容，编辑问题不会改变结果。要自由提问，请[接入真实模型](#接入真实模型)。

> Vite 开发服务同时提供网页和同源 API。`pnpm build` 只构建客户端静态文件，模型实验和流式回放还依赖[服务端中间件](apps/server/README.md)。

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

1. 展开左侧目录，打开左下角的「设置」，输入 OpenAI API 密钥并添加可用模型 ID。
2. 点击「测试连通」检查模型访问权限并保存。此检查只读取模型信息，生成回答还需支持 Responses 和所选协议。
3. 切到「真实模式」，在输入框中选择模型和推理强度，输入问题或选择预设题。按 `Enter` 提交，`Shift+Enter` 换行。

默认使用 C（Custom Tools + CFG）约束外层内容块。也可切换 A（Markdown 混排）或 B（Structured Outputs）。[比较三种输出格式](packages/parser/README.md)

> [!IMPORTANT]
> 一道题可能产生多次付费请求，包括组件查阅和最终生成。可选的[模型修复](apps/server/README.md#局部修复)默认关闭。密钥由本机服务按工作副本保存，Windows 使用 DPAPI，其他平台依赖私有文件权限。详见[配置和存储](apps/server/README.md#模型配置)。

### 排查一次回答

- 真实模式下打开**源码**，可对照原始输出、有效源码和修复记录。「运行记录」列出各阶段用量、诊断和操作，详见[字段与计时口径](docs/model-evaluation.md#页面检查器与本地回放)。
- **分享问题**时使用「导出脱敏摘要」。如需复现，切换回答前导出本地回放，通过输入框左侧按钮导入。回放含原文和操作输入，请私下保管。

## 工作原理

1. **Shared** 定义组件字段、默认行为、程序快照和事件契约。模型指令与[组件参考](docs/component-reference.md)读取同一份元数据。
2. **Server** 先提供按用途分组的组件索引。模型可直接回答，或先按需查阅详细契约。服务端逐块解析最终回答，借助 Babel 分析代码，将组件、状态和事件绑定编译成程序快照，通过 SSE 发布。
3. **Client** 在 Worker 内用 QuickJS WASM 执行同步计算。React 渲染通过校验的组件树，按稳定键保留用户正在编辑的控件。计算或校验失败时，上一版仍可操作。

项目以单条回答为状态边界，没有跨轮记忆。图片使用内置资源，图标支持受限的自绘 SVG 路径。模型脚本不能直接操作宿主页面或联网。服务面向本机使用，尚未覆盖生产部署所需的认证与容量验证。

## 运行检查

请在 Git 克隆的仓库中运行，评测工具会读取提交号。用 `pnpm eval:harness` 快速核对组件契约、沙箱、交互、恢复和流式状态。无需密钥。`pnpm eval:harness --plan` 可以预览[组件上下文对照](docs/model-evaluation.md#两层工程评测)的题目和规模，不会发出真实请求。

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

## 许可证

[MIT](LICENSE) © 2026 BreadIceCream and contributors.
