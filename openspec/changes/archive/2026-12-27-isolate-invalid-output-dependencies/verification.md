# 验收记录

- pnpm typecheck 通过。pnpm test apps/server packages/compiler packages/parser packages/runtime fixtures 首轮 536 项通过，额外新增的依赖分析测试和服务端模型流复核 38/38。5 KiB 严格编译基准 120 次无失败，本轮 P95 5.15 ms，未将其当作流式耗时。
- 三协议固定流在坏脚本及跨块依赖之后仍可把 30°C 换算到 86°F，原始位置和敏感信息过滤通过。缺失值和越权表达式混在一起仍拒绝，审计消耗计入原预算。
- Playwright dependency-isolation.spec.ts 1280/375 两项通过，保留 trace 和截图。主流继续、独立计算、键盘、焦点、部分完成和网络隔离通过。没有付费调用。
- 无法判定权限的未声明直接调用仍拒绝。只在已闭合代码边界隔离语法错误，无法解析的整个块不参与运行。
