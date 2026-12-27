# 验收记录

## 离线

- 先运行新回归，旧指令三协议均缺独立名称和读数的组合，v14-red-01 三项失败。随后保留既有断言与异常路径，按项目约定递增版本号。三协议的正向示例及 label、min、max 误用反例通过。
- `pnpm test apps/server/src/model fixtures/prompt-execution.test.ts --maxWorkers=2 --testTimeout=20000` 共 186 项通过。逐字段核对 56 个组件、302 个模型字段、权限和 4 组示例，三协议 QuickJS 均为 4 → 8 → 16。实际 SDK 请求中问题独立于指令，无评测题答案。
- 语义核对通过后执行 `node tests/live/measure-instructions.mjs --tokens`，o200k_base 本地估计 A/B/C 由 v13 的 4,527 / 4,594 / 4,582 降至 4,497 / 4,562 / 4,553。首次缺可用分词表，在允许读取公开词表后完成。没有把系统指令发给分词服务。
- `pnpm typecheck`、`pnpm build`、`pnpm test apps/server packages/protocol packages/compiler packages/renderer-react packages/components/src/content.test.tsx fixtures apps/client/src/experiment/replay.test.ts --maxWorkers=2 --testTimeout=20000`，56 个文件 1,551 项通过。v14-model-browser-01 在桌面和窄屏覆盖三协议、暂停、继续、模拟与检查器，30/30 通过。v14-example-browser-01 从实际 C 指令提取示例，1280 与 375 宽度下均读到 4、8、16。
- `node tests/live/run.mjs --offline readout-v14-frozen-01 --protocol cfg --baseline --workers 3 G01R1 G02R1 G25R1` 及续跑，三个槽位均完成、零上游访问。

## 真实样本

- `node tests/live/run.mjs --live foundations-v14-01 --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART`，六份指纹均与离线版本一致，六次主请求，零重试、零模型修复、零本地修复。全部严格编译并执行，输入 29,175、输出 6,922 个 Token。上一版输入 29,349、输出 5,776。输入变短不保证总成本下降。
- `node tests/live/generalization/browser.mjs foundations-v14-01 --foundations` 六份原文逐增量对照通过。独立重放原始快照，用 RuntimeController 和 QuickJS 验证 6 题的每一步输入。 六项业务均达到预期。375px 触屏操作见 foundations-v14-01/business-touch-01 的前五题及 business-touch-05 的礼盒，桌面键盘见 business-keyboard-01。礼盒测试中误选卡片定位和短时间内触摸已展开输入导致弹层重开的过程均保留。后者独立于模型指令，触屏可再次点空白收起，单独处理。详见[记录](../../../../docs/model-evaluation.md)。不据六题推断总体可靠性。
