# <img src="apps/client/src/lab-mark.svg" width="36" height="36" align="center" alt=""> Intelligence UI Lab

在模型写完回答之前，就能操作其中的界面。比如温度换算器的滑块先到了，你把它从 20°C 调到 30°C。后面生成的华氏读数第一次出现时就显示 **86°F**。

这个独立 Web 实现参考了 [OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)。模型用 Markdown、JavaScript 和 JSX 组合界面，浏览器在隔离环境里计算结果。拖动、筛选、换序和重置都在本地完成。

[快速开始](#快速开始) · [试用页面](#试用页面) · [接入真实模型](#接入真实模型) · [运行检查](#运行检查) · [开发文档](#开发文档)

![离线改期示例。左侧是可逐步操作的回答，右侧是本轮的生成时间、程序版本与操作记录。](docs/assets/model-experiment.png)

## 快速开始

在仓库根目录使用 Node.js 24 和 [pnpm 11.22.0](package.json)。安装依赖后，内置模拟场景都可以离线运行，无需 API 密钥。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [模型实验](http://localhost:5173/#model)，选择 **给例会改期**，按 `Enter` 发送。工作步骤出现后，点击「执行下一步」，观察判断依据与草稿怎样变化。打开右上角的「运行记录」查看程序版本和本地操作。这个示例使用模拟数据，不会访问邮箱或日历。

Vite 同时提供网页和同源 API。若 5173 已占用，请使用终端显示的端口。`pnpm build` 只生成客户端静态文件，模型实验和流式回放还需要[服务端中间件](apps/server/README.md)。

## 试用页面

| 页面 | 试一次 | 如何核对 |
| --- | --- | --- |
| [流式回放](http://localhost:5173/#stream) | 保持「温度换算」和「按阶段」，开始回放。暂停时调到 30°C，再点「继续」 | 华氏读数首次出现即为 86°F，滑块仍在 30°C |
| [组件库](http://localhost:5173/) | 查看 56 种组件的默认与自定义预设，选择「食谱配方」 | 从 3 份调到 6 份，普通面粉从 150 克变为 300 克 |
| [实验评估](http://localhost:5173/#lab) | 把「测试任务数量」从 100 调到 110，切换成本构成，再复制摘要 | 成本从 `16.80` 变为 `18.48` 美元，复制内容同步变化 |
| [程序回放](http://localhost:5173/#runtime) | 逐版检查状态、计算和事件 | 无效更新保留最后一次成功的界面 |
| [模型实验](http://localhost:5173/#model) | 在输入框内选择来源、场景或用例、输出协议。用 `Shift+Enter` 换行 | 每次提交独立运行，后续内容沿用本轮已修改的值 |

## 接入真实模型

1. 把根目录的 [`.env.example`](.env.example) 复制为 `.env`。已有配置时直接编辑该文件。
2. 设置 `IUI_ENABLE_LIVE=1`，填写 `OPENAI_MODEL` 与 `OPENAI_API_KEY`。模型需支持流式 Responses 和所选输出格式。
3. 进入模型实验，选择「真实模式」。可以选择 17 道预设题之一，或在「自定义问题」的空输入框按 `Tab` 填入 Agent Evaluation Lab 示例。确认问题后再发送。

> [!IMPORTANT]
> 真实调用可能产生费用。服务端只接受本机的真实请求。局部模型修复默认关闭，启用后可能追加请求。密钥只放在服务端读取的 `.env` 中。参见[模型配置与请求预算](apps/server/README.md#模型配置)。

默认协议 **C · Custom Tools + CFG** 约束外层内容块。也可选 **B · Structured Outputs** 或 **A · 现有 Markdown**。三条路径共用编译器、组件目录和运行时。[对照三种写法](packages/parser/README.md)

### 排查一次回答

打开「模型响应」核对原文和渲染结果。有修复时，可以查看「有效源码」和「修复记录」。在「运行记录」中查看主生成与各批修复的 Token 用量、耗时、诊断和操作结果。点击诊断位置可回到原文。

- 汇报运行情况时，选择「导出脱敏摘要」。
- 要复查输入和状态变化，生成结束后选择「导出本地回放」，通过输入框左侧的文件按钮导入。文件包含源码和用户输入，请仅在受控环境保管。
- 使用[专项采集工具](tests/live/README.md)时，逐题记录保存在 `test-results/runs/<批次名>/`。网页实验只在内存里保留本轮记录，切换实验前请先导出。

## 工作原理

1. **Shared** 定义组件字段、默认行为、程序快照和事件契约。模型指令与[组件参考](docs/component-reference.md)读取同一份元数据。
2. **Server** 逐块解析回答，借助 Babel 分析代码，将组件、状态和事件绑定编译成程序快照，通过 SSE 发布。
3. **Client** 在 Worker 内用 QuickJS WASM 执行同步计算。React 渲染通过校验的组件树，按稳定键保留用户正在编辑的控件。计算或校验失败时，上一版仍可操作。

项目以单条回答为状态边界，没有跨轮记忆。图片使用内置资源，模型脚本不能直接操作宿主页面或联网。当前服务面向本机实验，尚未覆盖生产部署所需的认证与容量验证。

## 运行检查

```sh
pnpm typecheck
pnpm test --maxWorkers=2
pnpm build
node --test tests/live/*.test.mjs tests/live/generalization/*.test.mjs
```

端到端测试使用独立的 `127.0.0.1:4173` 服务。Windows 在默认位置检测到 Chrome 时可直接使用，否则先安装 Chromium。

```sh
pnpm exec playwright install chromium
pnpm test:e2e --workers=2
```

以上检查不调用真实模型。要留存本次浏览器结果，请使用[独立输出目录](docs/development-workflow.md)。

## 开发文档

| 目标 | 入口 |
| --- | --- |
| 理解职责和技术取舍 | [架构](docs/architecture.md) · [服务端](apps/server/README.md) · [编译器](packages/compiler/README.md) |
| 组合与扩展组件 | [选型与视觉规范](docs/component-inventory.md) · [组件属性](docs/component-reference.md) · [样本](fixtures/README.md) |
| 理解动态列表和状态 | [运行时与动态视图](packages/runtime/README.md#动态视图与结构化状态) |
| 实施和验收变更 | [开发流程](docs/development-workflow.md) · [验收标准](docs/acceptance-criteria.md) · [现行规格](openspec/specs/) |
| 复核模型表现 | [评测与故障归因](docs/model-evaluation.md) · [v11 历史基线](docs/generalization-baseline.md) |
