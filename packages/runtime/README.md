# `@iui/runtime`

运行时把[程序快照](../protocol/src/types.ts)和一条回答的当前状态转换成可渲染的 UI 树。在仓库根目录执行 `pnpm exec vitest run packages/runtime` 可单独测试本包。 [固定回放样本](../../fixtures/runtime.ts)

## 快照如何提交

1. `RuntimeController` 检查回答归属与版本顺序，合并状态后试算候选。计算期间收到新输入时，按最新状态重算。失败保留最近一次成功提交的快照和界面。 [控制器](src/controller.ts)
2. `ExecutionEngine` 接收同步函数体、结构化状态副本和允许的输出名。可选的 `collections` 参数为指定输出授权 `number[]`、`string[]`、`string[][]` 或 `option[]`。选项为字符串列表或同质的 `{ label, value }` 记录列表。状态写入与动态视图单独授权 `data`。 [执行接口](src/engine.ts)
3. 浏览器从 `@iui/runtime/browser` 导入 `WorkerEngine`。每条回答按需启动模块 Worker，按顺序处理计算请求，默认启动时限 5 秒、单次请求时限 1 秒。故障会话会被丢弃，后续请求可启动新会话。 [浏览器适配器](src/worker-engine.ts)
4. 每次求值在独立的 QuickJS WASM 客体中运行。启动时按[共享清单](../protocol/src/native-globals.ts)保留同步计算入口，冻结内建对象。结构化状态助手只用额外的 `Reflect.ownKeys`，该入口也兼容已有回放。模型源码不能直接引用 `Reflect`。页面、网络、存储、剪贴板、消息、模块加载和动态编译接口均未向客体开放。执行预算为 16 MiB 堆、256 KiB 栈和 100 ms 求值时限。Worker 只交换声明的数据和错误类别。现有隔离验证覆盖单次求值和回答级会话。 [Worker 执行端](src/worker-entry.ts) · [QuickJS](src/quickjs.ts)
5. 输出按声明核对字段、类型和大小，只读取自有数据属性。宿主将结果填入模板后用 `validateTree` 检查实际树及图表长度、表格行宽等跨字段约束。所有校验通过后才一起发布树、状态和绑定。 [输出映射](src/materialize.ts)

## 修复控件的隔离试算

控制器先核对已有状态与可见界面，再按旧版和候选的活动节点及事件身份对[新增交互](src/repair-interactions.ts)做有界探测。普通编号的节点、恢复上游声明时重新出现的控件、原动态列表中的新行都用同一标准。只选择当前活动、未禁用且存在不同合法输入的 `onChange` 控件。模拟输入走与真实操作相同的写入和重新求值流程，核对绑定和可见读数。成功时提交未经模拟输入修改的候选，试探不会产生操作记录或占用真实事件序号。

取消或版本失效后，已在执行的单次求值受原时限约束，下一次视图或输入试算不会启动。用户写入先行，候选按最新状态重试。

每次候选最多探测 8 个控件，共享 32 次附加求值和 1 秒计时预算。无有效变化时可尝试少量同类输入，权限、求值和写入错误直接拒绝。按钮、尚未激活的面板和没有其他可选值的控件仍需专项验证。行为探测可以发现无效回调，不能替代业务公式的独立验收。

## 事件与回调

| 绑定 | 读取 | 事件权限 |
| --- | --- | --- |
| 直接读取 | `targets[].state` | 直接 setter 与控件指向同一状态。回调必须包含原绑定的写入 |
| 派生读取 | `targets[].output` | 静态组件须有显式 `action` 和 `writes`，编译时按词法依赖核对目标。仅声明一个输出名无法授权写入 |
| 动态元素 | 模板字段与稳定业务键 | 使用所属实例和模板已声明的事件写集合，在最新上下文重建闭包 |

例如，选择器可读 `options.includes(choice) ? choice : options[0]`，事件写回 `choice`。选项切换时只改变显示，用户选中后才写入。模板校验保留结构、字段类型和固定约束，依赖派生值的选项、范围、步长和日期关系在求值后的实际树上完整验证。

回调用 `action.source` 和 `action.writes` 求取整次事件的写入，输入值来自 `state.$event`。宿主检查每个写入的目标和值，从候选状态重新计算整棵树。一次事件调用多个 setter 时，所有写入随同一个事务提交。

## 动态视图与结构化状态

静态容器中可以嵌入列表或条件 JSX。如下 CFG 源文可交给 `compileSource(source, answerId, 'cfg')`，得到的快照用同一 `answerId` 的控制器加载。点击「添加」会创建新行，勾选和移除都只作用于对应业务 ID，移除最后一行会显示「暂无任务」。

```jsx
@@js
const [items, setItems] = useState([{id:"book", title:"读书", done:false}]);
const [next, setNext] = useState(1);
@@end
@@jsx
<Card>
  <Button label="添加" onClick={() => {
    setItems(prev => [...prev, {id:String(next), title:"任务 " + next, done:false}]);
    setNext(n => n + 1);
  }}/>
  {items.map(item =>
    <Row key={item.id}>
      <Checkbox label={item.title} checked={item.done}
        onChange={done => setItems(prev => prev.map(t => t.id === item.id ? {...t, done} : t))}/>
      <Button label="移除" onClick={() => setItems(prev => prev.filter(t => t.id !== item.id))}/>
    </Row>
  )}
  {items.length === 0 && <Text content="暂无任务"/>}
</Card>
@@end
```

编译器用 Babel 将容器内的 JSX 转成组件工厂，预先登记允许的组件、静态属性、可绑定字段和写入集合。Shared 校验模板和插入位置。QuickJS 返回模板号、业务键、动态字段及子项，宿主补齐静态属性、节点与事件标识。React 用节点 ID 协调列表。 [动态视图编译](../compiler/src/dynamic-view.ts) · [共享校验](../protocol/src/validate-views.ts) · [动态实例](src/dynamic-views.ts)

列表根的 `key` 应取稳定的业务 ID。键非空，最多 128 个 UTF-16 码元，有限数字键转为字符串。同一列表层的键唯一，不同分组可以复用局部键。节点身份包括静态位置及祖先的模板和业务键，重排后可以继续定位同一条记录。用数组下标作键时，重排会改变下标所代表的记录。

控制器只接受当前版本和已启用节点的事件。动态事件按稳定路径在新的 QuickJS 客体中重建闭包，因此读到的是本次事件处理时的状态。行移除后旧事件失效，重新插入同一业务键会得到新的事件 ID。流式快照保留同名且类型兼容的状态，避免将已填写的值恢复为初值。

- 状态支持有限数值、布尔、字符串、稠密数组和普通记录。状态字段须为无环的纯数据，更新保持顶层类型。条件表达式可用 `null` 表示不显示子项。用 `map`、`filter` 和对象展开从旧记录构造新值，普通局部集合可以在单次求值中修改。
- 状态和结构化输出分别受 64 KiB UTF-8、32 层及 4096 个条目限制。模板号、字段和子项也计入动态输出预算，可能在实际树达到 1024 个节点前触及上限。 [状态预算](../protocol/src/state-data.ts) · [输出预算](src/output-values.ts)
- 行内文本可用 `Text`，Markdown 放在独立内容块。允许的属性、资源及可写状态仍受共享目录和模板授权限制。 [组件属性参考](../../docs/component-reference.md)

## 交互性能与等价性

各动态表达式独立求值，相关列表行可放在同一个表达式内，减少反复启动客体的开销。按事件重新求值可以直接使用当前状态，代价是需要重建事件闭包和结果树。A 协议的原文只追加、已解析条目等价、且上一版无需隔离或修复时，编译器可复用已有结果，跳过相同的程序构建。流末仍复核收尾。 [增量编译](../compiler/src/index.ts)

QuickJS 按输出契约生成有界 JSON，Worker 转发文本并在浏览器接收端按原请求声明复核。控制器可直接使用已登记 Worker 入口校验过的结果，减少同线程重复遍历。自定义引擎可以返回对象，输出映射仍校验字段和结构。记录来源缓存只记忆内部槽检查，实际原型、描述符和值仍须读取校验。最终整树校验和事务提交适用于两种入口。 [Worker 接收端](src/worker-engine.ts) · [输出校验](src/output-values.ts)

在仓库根目录执行 `node tests/live/benchmark-views.mjs` 可用本地 QuickJS 分别测量 10、50、100 行列表。每档勾选 15 次并核对目标行，耗时包含事件求值、状态校验和结果树重建。浏览器 Worker 通信与绘制需按[端到端性能标准](../../docs/acceptance-criteria.md#5-性能与测量方法)另测。

### 历史同输入对照

[动态交互性能专项](../../openspec/changes/archive/2026-12-27-accelerate-dynamic-interactions/verification.md)以提交 `e032f68` 为基线，前后版本在同一进程交替执行相同输入，每次勾选后比较完整树和状态。每档各版本 16 次，表内为排序后第 9 个样本。这组数字用于该次对照。

| 列表规模 | 基线 | 专项版本 |
| --- | ---: | ---: |
| 10 行 | 67.3 ms | 42.7 ms |
| 50 行 | 222.0 ms | 78.8 ms |
| 100 行 | 414.0 ms | 124.6 ms |

同次专项还逐段复验真实文具采购单回答。A 协议的 954 段原文增量在逐步程序输出一致的条件下，编译耗时中位数由 8.29 秒降到 2.95 秒。该次测试时 B、C 仅按完整块编译，对照差异很小。当前版本支持在 JSX 块内提前发布，不能套用旧计时。计时覆盖编译，模型生成单独记录。

## 扩展与清理

- 新组件需要在协议和渲染器登记。动态属性的值域与授权由[共享元数据](../protocol/src/component-metadata.ts)决定。更换引擎时实现 `ExecutionEngine`，用相同的回放检查快照、事件、校验及失败回滚。
- 离开回答时调用控制器的 `dispose()`。只结束生成时保留控制器，用户仍可操作已展示的控件。
