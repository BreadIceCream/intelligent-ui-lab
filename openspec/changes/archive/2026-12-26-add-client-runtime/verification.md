# Phase 2 分段验证记录

按[验收清单](acceptance-checklist.md)中的编号记录真实结果。阶段完成后再推进，替身结果仅证明控制器行为。

### 规格覆盖索引

| [规格](specs/client-runtime/spec.md) | 覆盖的场景 | 清单编号 |
| --- | --- | --- |
| 固定快照回放 | 先操作再显示换算结果、回放结束后仍可操作 | A4、C1 |
| 回答内的状态与版本顺序 | 已有状态与新增状态、重复和跳版、试算时输入变化 | A4、A5、D2 |
| 受限求值和事件绑定 | 各类载荷与多处依赖、无效和过期事件、同步 JS 派生计算、非法计算结果 | B1、B2、C2、C3 |
| 保持控件身份与操作连续性 | 文本编辑时插入兄弟节点、拖动期间追加结果 | C4、C5 |
| 回答隔离与释放 | 同名状态与事件、销毁和重新创建 | A6、B5、D1 |
| 失败不污染有效版本 | 首次输入无效、部分试算后失败再恢复、事件导致非法结果 | A2、A6、C3、D2 |
| 权限和资源边界 | 越权和非法资源、超出资源预算、执行超时与重新加载、引擎加载失败 | A3、B3–B5、D3 |

## 2.1 程序契约与运行时核心

工作区已登记 `@iui/runtime`。执行 `pnpm install --offline --no-frozen-lockfile` 和 `pnpm -r list --depth -1`，确认七个项目，核心只依赖协议包。

A1–A6 通过。运行 `pnpm typecheck`、使用 `--lib es2022 --types node` 的独立核心类型检查，以及 `pnpm exec vitest run packages/runtime packages/protocol fixtures --maxWorkers=4`，9 个文件、408 项通过。首轮一项测试把含中文的字符串长度当成字节数。修正边界输入并保留中文和转义测试后复测通过。另用实际 UTF-8 字节计量核对 256 KiB、1,024 节点和 64 层上限及上限加一。

[回放测试](../../../../packages/runtime/src/replay.test.ts)记录 V2 输入 30 后，V3 派生 86 但不显示，V4 首次显示 86，结束后显示 32 和 212。控制器测试覆盖试算中修改为 35、首次发布 95、重复与跳版、同版本修复、状态清理及双实例隔离。此阶段只使用测试替身。

## 2.2 隔离执行

B1–B5 通过。实际锁定 `quickjs-emscripten-core` 与 `@jitl/quickjs-singlefile-browser-release-sync` 0.32.0。运行 `pnpm typecheck` 和 `pnpm exec vitest run packages/runtime --maxWorkers=3`，5 文件 65 项通过。独立使用应用 Vite 生产配置构建 runtime-engine 入口，得到独立 Worker、FFI 和 WASM 包。引擎测试含局部数组计算 198 → 189、64 KiB 输出边界及超限恢复。

`pnpm test:e2e tests/e2e/runtime-engine.spec.ts` 冷启动 Chrome 复测 9/9。首轮 7/9，开发依赖首次优化导致一次重载，另有递归超限被误归类为普通异常。将两个 Worker ESM 依赖排除出开发预打包，客体栈从 512 KiB 调为 256 KiB 并在宿主陷阱后丢弃受损实例。复测确认 Worker 内真实实例化 WebAssembly、16 MiB 堆限制、栈限制、100ms 中断、外层超时重建、启动失败重试、权限负例与销毁。测试使用模拟标记，不含真实敏感数据。

## 2.3 事件和连续交互

C1–C5 通过。运行 `pnpm exec vitest run packages/runtime --maxWorkers=3`（84 项）、`pnpm exec vitest run apps/client --maxWorkers=3`（58 项）、`pnpm typecheck`、`pnpm build`。真实引擎触发非法派生结果时，输入 40 被拒绝，仍保留 30/86；下一次 35 正常得到 95。控制器和视图测试分别覆盖非法载荷、步长、禁用、旧事件、快速输入及失败后回显。

Chrome `tests/e2e/runtime-replay.spec.ts` 专项 5/5。初测 C4 同时匹配预览和 JSON，改为仅定位可见预览并复测。V4 第一个读数为 86°F，没有中途回跳，最终可改到 32°F 和 212°F。指针按住跨版从 30 拖到 75 后显示 167°F，原控件实例未更换。中文选区在前插说明后保留。留存 `temperature-v4-86.png`、`temperature-drag-v4.png`、`coffee-five-events.png`、`coffee-selection-preserved.png`。

## 2.4 综合验收

D1–D3 通过。Chrome 在 1280px 浅色、375px 深色检查两条回答，并覆盖错误候选、计算超时、重复与乱序、事件失败和重试。A 超时时 B 可正常修改，A 修复后继续使用原值。首次失败保持空视图，修正同版本后首次显示 95°F，非法输入 40 后恢复原值与计数。

截图复核发现手动提交 V3 后时间线仍高亮 V2。增加手动跳版用例，在旧实现中复现 V1 → V3 后仍显示 V1。改为按已提交版本定位并保留预设异常的同版重试。页面单测 6/6，`runtime-isolation.spec.ts` 复测 6/6，两种视口下均正确高亮 V3，下一步进入 V4 并显示 86°F。

D4–D5 通过。2026-12-26 在 Windows、Node.js 24.19.0、pnpm 11.22.0、Chrome 159.0.8154.108 复核。

| 执行项 | 实际结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 类型检查和生产构建通过。回放页与执行引擎独立分包 |
| `pnpm test --maxWorkers=4` | 25 文件、665 项全部通过，包含手动跳版回归 |
| `pnpm test:e2e --workers=3` | 69/69 通过，覆盖 Phase 1 的 30 对预设及食谱、温度和出行预算。浏览器输出目录共 180 张 PNG |
| 生产包独立 Vite preview | 临时地址 127.0.0.1:4174 返回 200，Chrome 观察到打包后的 `worker-entry-BKF11EaR.js`，30°C → 86°F，回放结束后 100°C → 212°F。未观察到源码、业务接口及外部请求。临时服务已停止 |
| `openspec validate add-client-runtime --type change --strict`、`openspec validate --all --strict`、`openspec doctor --json` | 当前变更、两份主规格及项目健康检查均通过 |

截图位于 `test-results/e2e/`，按文件名查找 `dual-1280-light.png`、`dual-375-dark.png`、`recovery-95.png`。生产预览截图为 `test-results/production-runtime-212.png`。测试输出为本机证据，复跑会刷新，未纳入 Git。

本轮核对了 7 项需求、20 个规格场景和 21 个检查项。使用完整固定快照和桌面 Chrome 模拟窄屏。未测试其他浏览器、真机、真实源流切分、Server、模型、异步资源、生产级安全隔离或 L3 性能指标。
