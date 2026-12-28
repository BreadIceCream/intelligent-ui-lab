# Intelligence UI Lab

用自然语言生成可以直接操作的回答。模型输出 Markdown、JavaScript 和 JSX，用户可以在生成结束前调整控件。后续内容读取已经修改的值，日常交互在浏览器本地完成。

例如，模型正在生成温度换算器。你把滑块从 20°C 调到 30°C，随后到达的华氏温度读数会直接显示 **86°F**。换算过程无需再次请求模型。

这是一个独立的 Web 实现，设计参考 [OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/)。项目提供本地实验、流式回放和模型评测工具。

[快速开始](#快速开始) · [页面导览](#页面导览) · [接入真实模型](#接入真实模型) · [运行检查](#运行检查) · [开发文档](#开发文档)

## 快速开始

使用 Node.js 24 和 [pnpm 11.22.0](package.json)。在仓库根目录运行以下命令。离线演示无需 API 密钥。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端打印的地址，默认是 [localhost:5173](http://localhost:5173/)。Vite 同时提供页面和同源 API。端口被占用时，请把下文链接的端口换成终端显示的值。

### 用一分钟验证流式交互

1. 打开[流式回放](http://localhost:5173/#stream)，选择「温度换算」和「按阶段」，点击「开始回放」。
2. 等状态变为「已暂停」，将滑块调到 30°C，再点「继续」。如果再次暂停，继续到回答完成。
3. 确认华氏读数第一次出现就是 86°F。再调到 100°C，读数应更新为 212°F。

## 页面导览

| 页面 | 可以试什么 | 数据来源 |
| --- | --- | --- |
| [组件库](http://localhost:5173/) | 对比 56 种组件的默认和自定义样式，编辑节点树，把松饼食谱从 3 份调到 6 份 | 本地样本 |
| [实验评估](http://localhost:5173/#lab) | 将任务数从 100 调至 110，成本从 $16.80 变为 $18.48，切换分析视图并复制摘要 | 固定程序 |
| [程序回放](http://localhost:5173/#runtime) | 逐版查看程序、状态、派生值和事件，观察错误回滚 | 固定快照 |
| [流式回放](http://localhost:5173/#stream) | 暂停、继续、按字符或字节分块，验证中断期间的操作 | 本地 HTTP 与 SSE |
| [模型实验](http://localhost:5173/#model) | 在单轮聊天中提交问题，边生成边操作回答 | 默认离线，可选真实模型 |

模型实验的底部输入框内提供三个选择器，分别用于回答来源、模拟场景或测试用例、输出协议。按 `Enter` 发送，按 `Shift+Enter` 换行。聊天区展示本次提交的问题和流式回答，再次发送会开始新的一轮。

要查看文字和界面怎样陆续出现，在「离线模拟」中选择「智能体工作流」，输入“演示如何处理一封改期邮件”并发送。在后续内容到达前点「执行下一步」，观察步骤和草稿变化。这个示例只在本地运行。

在「离线模拟」中选择「野餐采购」，输入任意非空问题并提交。点击「再加一份」，应付金额从 30 元变为 45 元。「局部错误」或「中途断流」场景可用于检查哪些内容仍能操作。

## 接入真实模型

1. 在项目根目录将 [`.env.example`](.env.example) 复制为 `.env`。已经有该文件时直接编辑，避免覆盖密钥。
2. 设置 `IUI_ENABLE_LIVE=1`，填写 `OPENAI_MODEL` 和 `OPENAI_API_KEY`。模型需要支持流式 Responses 和所选输出协议。
3. 打开[模型实验](http://localhost:5173/#model)，在输入框内切换到「真实模式」，从 17 道用例中选一道或输入自己的问题，按 `Enter` 或点击发送。选择「自定义问题」时，在空输入框按 `Tab` 可填入 Agent Evaluation Lab 示例。

真实模式的源码侧栏默认收起。点击「模型响应」查看同一轮回答的原文。存在已应用的修复时，可切换到「有效源码」与「修复记录」。点击诊断中的位置可定位到对应原文。桌面侧栏在回答右侧，窄屏以覆盖面板打开，按 `Esc` 或点击关闭按钮返回聊天。

打开「运行记录」可查看主生成与各批修复的 Token 用量、耗时、快照、状态变化和操作失败原因。离线模拟也可查看运行记录。排查问题时优先导出脱敏摘要。要在本机复核交互，生成结束后选择「导出本地回放」，再通过输入框左侧的文件按钮导入。**回放文件可能包含源码和用户输入，请勿公开分享。** [记录边界与复核方法](docs/model-evaluation.md#页面检查器与本地回放)

| 试用问题 | 重点观察 |
| --- | --- |
| 文具采购单 | 新增商品、修改单价、上移并删除，确认品名与小计跟随同一行 |
| 搬家检查表 | 分组勾选、撤销、删除，核对各组和全表的完成数 |
| 借阅筛选 | 组合书名与借阅状态，查看空结果，再清空筛选 |

默认协议为 **C · Custom Tools + CFG**。还可选择 **B · Structured Outputs** 或 **A · Markdown 混排**。三者共用编译器和运行时，失败时不会自动换协议。详见[请求格式与模型配置](apps/server/README.md)。

> [!IMPORTANT]
> 真实请求可能产生费用。服务端只接受本机的真实模式请求，并在每次提交时读取根目录 `.env`。局部模型修复默认关闭，启用 `IUI_ENABLE_MODEL_REPAIR=1` 后可能产生额外请求。请勿在前端、问题、截图或提交记录中包含密钥。

<details>
<summary>可选配置和局部修复</summary>

| 配置 | 留空时的行为 |
| --- | --- |
| `OPENAI_MAX_OUTPUT_TOKENS` | 请求中省略输出上限 |
| `OPENAI_TIMEOUT_MS` | 服务端使用 120 秒的总时限 |
| `IUI_REPAIR_MODEL` | 沿用主模型 |
| `IUI_REPAIR_TIMEOUT_MS`、`IUI_REPAIR_MAX_OUTPUT_TOKENS` | 不单独设置修复超时或输出上限，整条回答仍受总时限约束 |
| `IUI_REPAIR_MAX_REQUESTS` | 每条回答最多追加 1 次请求。模板显式填写 3，可改为其他正整数 |
| `IUI_REPAIR_MAX_TARGETS` | 每次最多处理 3 个目标，可设置为 1 至 3 |

可确定的视觉属性问题在本地处理，不消耗模型请求。仅当服务端能限定修复范围并验证候选时，才会尝试[独立修复请求](apps/server/src/model/README.md#独立修复请求)。

</details>

## 工作原理

```mermaid
flowchart LR
    A[模型输出或固定源文] --> B[Server · 解析与编译]
    B -->|SSE 程序快照| C[Client · 回答状态]
    C <-->|计算与事件| D[Worker · QuickJS WASM]
    C -->|已校验的 UI 树| E[React 组件]
    E -->|用户输入| C
```

- **Server** 用共享目录构造模型指令，用 Babel 解析源码，编译组件和事件绑定。模型代码只在客户端隔离引擎中执行。
- **Shared** 定义组件、属性、消息和程序契约。**Client** 负责默认样式、状态、交互和渲染。动态行按稳定键识别，失败的更新保留上一次有效结果。
- **使用边界** 以单条回答为单位管理状态。模型程序不能访问 DOM、联网或导入模块。图片来自本地目录，地图使用离线数据。项目未实现跨轮对话记忆，也未提供生产部署所需的认证和运维体系。

## 运行检查

```sh
pnpm typecheck
pnpm test
pnpm build
```

浏览器测试会在 `127.0.0.1:4173` 启动独立服务，请预留该端口。首次运行可用以下命令安装 Chromium 并启动测试。Windows 在默认安装位置检测到 Chrome 时会使用它。

```sh
pnpm exec playwright install chromium
pnpm test:e2e --workers=2
```

`pnpm build` 生成客户端静态文件。单独托管这些文件无法提供模型和回放接口，服务端接入见 [Vite 配置](apps/client/vite.config.ts)。以上常规检查不需要真实模型。付费评测单独执行，参见[评测说明](docs/model-evaluation.md)。

## 开发文档

| 我想了解 | 从这里开始 |
| --- | --- |
| 模块职责和技术取舍 | [架构设计](docs/architecture.md) · [开发原则](docs/architecture.md#2-职责与依赖) |
| 如何组合和扩展界面 | [组件选型与视觉规范](docs/component-inventory.md) · [属性参考](docs/component-reference.md) |
| 如何编写动态列表 | [动态视图与结构化状态](docs/dynamic-views.md) · [编译器接口](packages/compiler/README.md) |
| 如何贡献和验收 | [开发流程](docs/development-workflow.md) · [验收标准](docs/acceptance-criteria.md) · [OpenSpec 规格](openspec/specs/) |
| 如何复现模型问题 | [模型评测](docs/model-evaluation.md) · [故障归因与恢复案例](docs/model-evaluation.md#故障归因与恢复案例) |

提交变更时请说明可复现的输入、预期行为、受影响的模块和实际验证结果。涉及模型时，请将首轮结果、修复和离线重放分别记录。
