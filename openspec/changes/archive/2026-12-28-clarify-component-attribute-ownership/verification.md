# 验收记录

## 契约与本地恢复

- `pnpm typecheck`、`pnpm build` 和 `pnpm test apps/server packages/protocol packages/compiler packages/renderer-react packages/components/src/content.test.tsx fixtures apps/client/src/experiment/replay.test.ts --maxWorkers=2 --testTimeout=20000` 56 个文件 1,548 项通过。最终复验记录在 v13-gate-02。前一轮三项文案断言失败的日志保留。
- 逐行还原 A/B/C 清单，比对 56 个组件的 302 个模型字段、规则、默认值和绑定。四组示例在 QuickJS 验证。检查未声明的属性、动态表达式、业务字段、外部访问和无法确定的展示语义均不按容器外观处理。已登记字段名可以进入诊断，任意私有字段名不回传。
- `node tests/live/measure-instructions.mjs --tokens` 的 o200k_base 估计值，A/B/C 分别由 v12 的 4,768、4,835、4,823 降至 4,527、4,594、4,582。相同版本的展开说明分别为 6,055、6,179、6,167。缓存、协议工具和用户输入不计入这项测量。
- Card 和组件预览浏览器回归 63/63。两题 v12 逐字重编均严格通过，无需修复。桌面和 375px 复核成功，轮播 120 → 180 → 156 秒，礼盒 3 → 10 元后交换顺序仍然正确。记录见 ownership-v13-recompiled-01、ownership-review-2026-12-27T16-26-06-109Z-51bc44 和 ownership-card-regression-01。

## 新生成与局限

- 固定版本，先执行 `node tests/live/run.mjs --offline ownership-v13-frozen-01 --protocol cfg --baseline --workers 3 G01R1 G02R1 G25R1` 及续跑检查，均无上游访问。再用 `node tests/live/run.mjs --live foundations-v13-01 --protocol cfg --natural --workers 3 LABEL WINDOW PANELS PLOTS LAYER CART` 采集。六题配置指纹匹配离线快照。
- `node tests/live/generalization/browser.mjs foundations-v13-01 --foundations` 和实际业务操作复核。主请求 6 次，无额外修复，协议 6/6，严格编译与业务各 4/6。四题通过，另两题误把 label 或 min/max 传给只读 Value，各少一项读数，计入失败。CART 首轮浏览器脚本定位失败已保留，修正定位后通过，不涉及新模型请求。详见 [实测记录](../../../../docs/model-evaluation.md)。未把重编或新生成并入历史分数。
