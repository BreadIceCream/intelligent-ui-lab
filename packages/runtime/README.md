# @iui/runtime

这个包将一份完整的程序快照和一条回答的当前状态转换成可渲染的 UI 树。工作区根目录执行 `pnpm exec vitest run packages/runtime` 可单独测试它。样本见[固定回放](../../fixtures/runtime.ts)，协议见[快照类型](../protocol/src/types.ts)。

## 先读哪一层

1. [控制器](src/controller.ts)负责回答归属、版本顺序、状态合并、失败回滚和订阅。只有整次操作成功才替换有效快照。候选计算期间若又发生输入，按最新值重算。
2. [执行接口](src/engine.ts)只接收同步函数体、状态副本和允许的输出名。返回值是异步交付的标量映射，测试可以注入完全不解析源码的替身。
3. [浏览器适配器](src/worker-engine.ts)从 `@iui/runtime/browser` 导入。每条回答拥有一个按需启动的模块 Worker，按顺序处理计算请求。初始化和执行分别设超时，故障后丢弃失效会话并在下次调用时重建。
4. [执行端](src/worker-entry.ts)只向 [QuickJS](src/quickjs.ts) 传数据。业务程序在 WASM 客体中运行，Worker 不把自身 API 或宿主引用交给它。结果只允许声明的有限数、布尔值和字符串。错误仅跨边界传递类别。
5. [输出映射](src/materialize.ts)重新检查字段、类型和大小，将目标属性填入模板，最后复用 `validateTree`。只有合法结果才进入 React。

## 扩展时的检查

- 新增展示组件时，先在协议和渲染器登记。如果需要动态属性，在 [program-targets.ts](../protocol/src/program-targets.ts) 声明它允许接收的标量种类。组件由宿主绘制，程序不需要 DOM 权限。
- 更换计算引擎时，实现 `ExecutionEngine` 并复跑同一组回放。不得把由程序指定的对象或可执行回调直接送进视图。
- 销毁回答时调用控制器的 `dispose()`。结束生成只停止接收版本，已展示的控件仍需交互，不能提前销毁。

本包用于教学实验。当前权限、时间和内存限制针对单次程序，未验证多租户或生产级隔离。
