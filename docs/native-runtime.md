# 原生 JavaScript 运行时的设计取舍

**Babel 处理语法与词法绑定，QuickJS 执行标准 JavaScript，项目编译器连接 UI 契约。** 这个边界适用于三种输出协议。具体审查原则见[架构设计](architecture.md#2-职责与依赖)。

## 为什么由引擎执行计算

早期的表达式翻译器需要为数组、字符串和数值方法逐个分类。真实回答中的 `filter(Boolean)`、局部解构等写法曾在 Babel 可解析、引擎可执行的情况下被中间层拒绝。详细案例见[真实生成与错误恢复](natural-recovery-evaluation.md)。

[OpenAI 的 Intelligent UI 工程文章](https://openai.com/index/how-we-built-intelligent-ui/) 介绍了服务端编译响应、客户端运行程序和平台渲染器三个职责，也说明了交互早于生成结束时保留状态的必要性。这里借鉴的是职责划分。文章没有指定本项目使用的 QuickJS、快照格式或绑定实现。

| 方案 | 对新增 JavaScript 写法的影响 | 流式状态与代价 |
| --- | --- | --- |
| 逐方法翻译 | 新写法需要项目维护额外分类与翻译 | 部分错误可提前发现，编译规则与引擎语义容易分离 |
| 整个界面和闭包保存在常驻虚拟机 | 可以支持动态生成的组件树 | 新源码替换、状态迁移、部分提交、撤销失败事件与回放都需重新设计 |
| 原生计算和声明式界面快照 | 数据运算直接执行，模型只获得明确提供的外部入口 | 保留现有事件身份、可回放的回答状态和事务校验。每次交互重新计算，部分错误推迟到运行时 |

项目采用第三种方案。客户端保留回答状态和最后一次有效程序，隔离上下文按次创建。动态子项由[组件工厂](../packages/compiler/src/dynamic-view.ts)生成，交互时根据稳定路径重新建立闭包。这样可以在流式补全或候选失败时保留用户输入，同时避免在宿主保存可执行的模型函数。

## 一条回答怎样执行

1. A/B/C 解码器识别正文、脚本与 JSX 的完整边界。示例代码不执行。Babel 建立语法树，[traverse](https://babeljs.io/docs/babel-traverse) 核对词法引用和声明归属。已知的缺名和传递依赖只有在可以安全删除时才被隔离。
2. [程序组装器](../packages/compiler/src/expression.ts) 把状态声明映射到回答状态，提取事件授权与输出名。[generator](https://babeljs.io/docs/babel-generator) 将正常脚本和表达式输出成 JavaScript，保留引擎对局部变量、函数提升、集合、解构、展开和方法查找的处理。服务端不会把模型代码交给 Node 执行。
3. [组件编译](../packages/compiler/src/program.ts) 将 JSX 映射到注册的类型，验证字段、节点身份和事件。客户端收到的是可校验的模板、绑定、输出与程序。JSX 只描述注册组件，脚本内不接受任意 JSX 节点或 HTML。
4. [运行时](../packages/runtime/src/quickjs.ts) 在专用 Worker 中按次创建隔离上下文。[QuickJS](https://bellard.org/quickjs/quickjs.html) 提供 JavaScript 语义，[WASM 绑定](https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten/classes/QuickJSRuntime.md) 提供中断、堆和栈预算。运行时在启动时捕获内部编译入口、移除动态代码和模块能力、冻结可达内建对象。局部对象可以修改。原生语义受引擎版本及同步、权限、资源约束。
5. 交互时由宿主验证节点、事件和值，只有授权 setter 可以更改声明的状态草稿。事件的返回结果、计算输出和当前可见树全部合法才提交。动态下标、会抛错的本地调用等由引擎判断，异常不会直接改掉已提交状态。

## 执行与数据边界

| 对象 | 限制 | 实现 |
| --- | --- | --- |
| 原始回答 | UTF-8 最多 64 KiB | [内容输入](../packages/compiler/src/program.ts) |
| 程序快照 | 最多 256 KiB，静态模板上限 1024 个节点、64 层 | [程序输入校验](../packages/protocol/src/program-input.ts) |
| 单次 QuickJS 求值 | 16 MiB 内存、256 KiB 栈、100 ms 执行时限 | [QuickJS 适配](../packages/runtime/src/quickjs.ts) |
| Worker | 默认启动时限 5 秒，单个请求 1 秒，必要时终止并按需重建 | [Worker 引擎](../packages/runtime/src/worker-engine.ts) |
| 状态与结构化输出 | 使用有界纯数据，分别受 64 KiB、32 层、4096 条目约束。动态结果自身也消耗预算 | [状态校验](../packages/protocol/src/state-data.ts) · [输出校验](../packages/runtime/src/output-values.ts) |

容量上限和执行截止时间同时生效。符合条目数限制的输入仍可能因计算超时而被拒绝。Worker 时限包含线程间通信等开销，与 QuickJS 单次执行时限分别检查。

- 回答状态可以是标量、稠密数组或普通记录。输入控件的事件载荷仍是标量。局部计算可以使用 Map 和 Set，交给表格、图表时须投影为相应字段允许的数据形状。
- 外部入口由[共享能力清单](../packages/protocol/src/native-globals.ts)限定。不能导入模块、访问宿主、联网、异步调度或动态执行任意代码。计算函数与引擎句柄不能跨界。
- 引擎按声明的字段打包结果，宿主检查数据种类、结构和大小。运行失败时整次事务回滚。无先前成功版本时，不能保证仍有可显示的局部结果。
- 复核旧版本行为时，保留原始输入并用目标版本重新编译。不要将旧的已编译快照当作新版本的行为基准。对照方法见[动态视图与性能](dynamic-views.md#交互性能与等价性)。

## 历史验证 · v8 原始回答

使用 gpt-6-luna、CFG 和 v8 指令生成 11 份回答，主请求共用 50,257 个输入 token、24,620 个输出 token。11 次都收到了完整协议输出。第一轮 8 份通过整篇严格编译，另 3 份只能显示局部。修正多根 JSX、后置声明和动态图标后，离线重放相同的 13,999 个原始增量，11 份均通过，逐片最终快照与整篇编译一致。两个成绩使用同一批原文，不能据此预测 v9 提示词下重新生成的成功率。本批没有发生额外模型修复。原始记录口径见[原生程序验收](../openspec/changes/archive/2026-12-27-adopt-quickjs-native-programs/verification.md)和[视图绑定复核](../openspec/changes/archive/2026-12-27-link-streamed-ui-components/verification.md)。

| 实例 | 原文揭示的问题或所用能力 | 复核结果 |
| --- | --- | --- |
| 订单分组 | Map、Set、排序之后，一个块包含三个并列根 | 汇总从 190 变成 150，空态与重置可用 |
| 排班 | 嵌套循环、动态下标、数组追加 | 2 台为 20、19 分钟，3 台各 13 分钟 |
| 读数 | 去重、排序、无效输入与空态 | 去重后从 6 项变成 5 项，中位数从 9.5 变成 7 |
| 咖啡店 | 视图先引用后续计算 | 应付额 48 → 49.20 → 65.40 → 84.60。复制取最近结算快照，随后编辑购物车不会改变它 |
| 任务计划 | 按状态切换本地图标 | 工期从 6 变为 9，撤销设计任务也撤销印刷任务 |
| 印刷报价 | 原文指定两位小数，共享层此前混淆默认与显式精度 | 顶部报价从 ¥1,580.00 变为 ¥3,240.00，均价 ¥16.20，重置后恢复 |

咖啡店的复制偏差可追到模型将复制内容绑定在结算按钮写入的状态。运行时忠实执行了这段程序。若要求复制正在编辑的订单，需要在业务验收中明确核对结算后再次改动的效果。编译通过不能替代这层检查。

原始材料只保存在采集机器上。具备 `quickjs-runtime-v8` 批次时，可在仓库根目录重编并回放。目标批次名必须未使用。

```sh
node tests/live/rebuild-view.mjs quickjs-runtime-v8 new-run QUOTE GROUP CAFE PLAN
node tests/live/replay.mjs new-run QUOTE GROUP CAFE PLAN
```
