# Phase 3 验收记录

2026-12-26，Windows，Intel Core i9-14900HX，Node 24.19.0，pnpm 11.22.0。离线编译和客户端引擎联调通过。

| 检查 | 操作与结果 |
| --- | --- |
| A、C、E | `pnpm test packages/parser` 21 项。编译器完整与会话测试随全量回归通过。JSX 示例无绑定。混排保序，CRLF、残缺属性和表达式、原文不变、空容器、原型键、未知组件、未授权回调、深度和 UTF-8 预算均有断言。派生式只静态生成受限代码 |
| B、D、F | `pnpm test fixtures/source.test.ts` 8 项。真实 QuickJS 在语法单元、逐字符、种子 42 与单字节解码四种输入下都得到 86、32、212，检查每版绑定与输入、首次结果及最终等价。语法错误后调至 35，修复为 95。份数为 6、1、12、3 时两种配料按比例变化。首次新增开关测试误用 change，改用 check 后金额 30 → 36 → 24 |
| G | `pnpm test fixtures/compile-benchmark.test.ts --reporter=verbose --silent=false`，Vitest 单独测量解析至校验通过，5,089 UTF-8 字节，预热 20 次，120 次有效，失败 0，近邻秩 P50 0.118 ms、P95 0.2034 ms，低于 20 ms 目标 |
| 回归 | `pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=4` 29 个文件、733 项全部通过，`openspec validate --all --strict` 通过 |

完整回归后补充了去重和快照副本边界，重新执行编译器、解析器和源文集成测试 69 项及类型检查，全部通过。

本阶段没有修改浏览器界面。未测 HTTP、SSE、浏览器绘制时间和模型生成质量。
