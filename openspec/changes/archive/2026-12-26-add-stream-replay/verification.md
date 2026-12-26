# Phase 4 验收记录

2026-12-26，Windows、Node 24.19.0、pnpm 11.22.0，本地 Node HTTP、Vite 和 Chrome。输入为固定源文，未使用模型。

| 核对项 | 实测 |
| --- | --- |
| A | `pnpm test packages/protocol/src/stream.test.ts` 9 项。共享校验补齐滑块默认值。真实 HTTP 测试 11 项，覆盖请求拒绝、会话超时与回收、中文跨 HTTP 块。客户端覆盖半帧、CRLF、跨回答、异常 EOF 及大小限制 |
| B、C | Chrome 使用真实 Worker。按阶段、字符、种子 42 随机块、UTF-8 字节分别暂停后从 20 拖到 30，首个读数 86，Home 和 End 分别 32、212。仅请求一次回放与一次继续。重发 V2、V1 均忽略，滑块仍为同一实例。跨版本拖到 75 得 167。备注框保留焦点、选区和替换结果 |
| D、E | 语法错误有阶段和行号，继续调至 35，除零候选未应用，修复版首次为 95。中断和取消均保留控件，重启使用新 ID 与默认值。补测取消时正在执行的候选不会迟到提交 |
| F | `pnpm test:e2e tests/e2e/stream-replay.spec.ts --workers=2` 9 项浏览器断言通过。首轮修改选择器时遇到页面重载和定位失败，稳定后复测。最终桌面控件并排，390px 深色纵排，无页面横向滚动。截图输出 stream-desktop-light.png、stream-mobile-dark.png |
| 综合 | `pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=4` 33 文件 762 项通过。首次独立 preview 发现 Node 无法解析 TS 工作区导入。改用 Vite runnerImport 后，生产预览端口 4197 的 byte 流依次收到 1、2、2、1、3、4 和完成事件，暂停前没有公式。开发模式直接读取 Server 源码返回 403 |

未单独测量绘制延迟。未覆盖其他浏览器和真机。

全量 Chrome 执行 pnpm test:e2e --workers=3，78 项逐项显示通过，旧配置在子进程收尾时阻塞，未取得正常退出码。尝试在不同沙箱复用端口时遇到连接超时。改由 Playwright globalSetup 在同一进程管理 Vite 后重跑流式专项，9/9 通过，42.3 秒，退出码 0。新配置下再次运行全量 pnpm test:e2e --workers=3，78/78 通过，耗时 3 分钟，退出码 0，182 张本地截图。OpenSpec 严格校验通过。
