# 验收记录

- 真实模式占位提示词共 446 个字符。核对默认开启记忆与重排时，解决率为 64% + 8% + 5% = 77%，100 项成本为 100 × (12 + 3 + 1.8) 美分 = 16.80 美元，均衡策略耗时 100 × 3 ÷ 4 = 75 分钟。
- `pnpm test apps/client/src/model/ModelPage.test.tsx apps/server/src/model --maxWorkers=2` 通过 53 项，验证占位文本不包含注册组件名、代码语法和实现指令，编辑后的问题被正确提交。`git diff --exit-code HEAD -- apps/server` 通过，服务端 v3 指令、布局与视图切换建议、测试和说明与提交 `61568dc` 一致。
- `pnpm exec playwright test tests/e2e/model-placeholder.spec.ts --workers=1 --output=test-results/e2e-outcomes` 通过 3 项，验证桌面与窄屏显示、Tab 和 Shift+Tab、触屏填入及来源隔离。未请求付费模型，未评测真实生成质量。
- `pnpm typecheck`、`pnpm build` 和 `openspec validate --all --strict` 通过。
