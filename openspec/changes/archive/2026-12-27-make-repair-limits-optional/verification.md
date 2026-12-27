# 验收记录

- 回归测试先复现了空值仍使用固定限制、缺少可选参数时请求失败的问题。修改后 pnpm test apps/server --maxWorkers=3 通过 163/163，pnpm typecheck 通过。
- 模拟 SDK 请求验证未填、只配输出上限、只配超时和两项显式配置。主回答总时限可取消没有独立超时的在途修复，保留前序有效快照。
- node tests/live/repair.mjs --offline repair-optional-limits-01 用一批模拟修复补回两处，温度 30→86 和 35→95 通过。未向外部模型发送请求。
- 验证 .env 和 .env.example 中两项均只出现一次且为空。本机 .env 的其他内容不变，仍受 Git 忽略。git diff --check 通过。
