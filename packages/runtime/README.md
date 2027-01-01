# `@iui/runtime`

运行时将[程序快照](../protocol/src/types.ts)和一条回答的当前状态转换为可渲染的 UI 树。浏览器从 `@iui/runtime/browser` 导入 `WorkerEngine`。应用只结束生成时保留控制器，离开回答时调用 `dispose()`。见[固定程序回放样本](../../fixtures/runtime.ts)。

## 快照如何提交

1. [`RuntimeController`](src/controller.ts)核对回答归属与递增版本，沿用同名且顶层类型兼容的状态。试算期间若收到新输入，按最新状态重新计算。
2. [`ExecutionEngine`](src/engine.ts)接收同步函数体、状态副本和声明的输出名。`collections` 为相应输出授权 `number[]`、`string[]`、`string[][]` 或 `option[]`。选项为同质的字符串或 `{ label, value }` 列表。状态写入和动态视图使用单独授权的 `data`。
3. [Worker](src/worker-engine.ts)按回答复用并串行处理请求，[QuickJS WASM](src/quickjs.ts)每次求值创建独立客体。客体仅开放[共享清单](../protocol/src/native-globals.ts)上的同步计算能力，内建对象冻结。旧回调所需的 `Reflect.ownKeys` 也保留，模型编译入口仍禁止直接引用 `Reflect`。DOM、网络、存储、剪贴板、动态编译和模块加载都不向客体开放。
4. 宿主按声明核对[输出字段](src/output-values.ts)、类型与大小，只读取自有数据属性。将结果填入模板后再次校验实际树，包括图表长度、表格行宽等跨字段约束。状态、节点和绑定作为同一[事务](src/materialize.ts)提交。失败时保留最近一次成功的程序和界面。

模型实验与本地导入启用 `recoverAppearance`，求值后只有已登记的可选外观字段才能恢复为默认值并记录。固定程序回放与严格评测默认关闭此选项。见[外观值处理](src/materialize.ts)。

## 事件与回调

[事件入口](src/control-events.ts)核对版本、节点、事件标识、禁用状态、活动面板和载荷。点击无需载荷，值变化使用已校验的新值。

| 绑定 | 读取 | 写入 |
| --- | --- | --- |
| 直接读取 | `targets[].state` | setter 绑定同一状态，受限回调必须包含相应写入 |
| 派生读取 | `targets[].output` | 静态控件需显式声明 `action` 和允许写入的 `writes` |
| 动态元素 | 模板字段与稳定业务键 | 按当前实例和模板的写集合重建回调 |

例如选择器可读 `options.includes(choice) ? choice : options[0]`，事件写回 `choice`。选项集合变化时只重新计算显示，用户操作才提交新状态。回调接收的值放入 `state.$event`。宿主核对所有写入后重新计算树，一次事件调用多个 setter 时整体提交。见[写入实现](src/event-writes.ts)。

## 动态视图与结构化状态

将下面的 CFG 源文交给 `compileSource(source, answerId, 'cfg')`，再用同一个 `answerId` 的控制器加载快照。点击「添加」创建新行，勾选与移除按业务 ID 生效。

```text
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

- QuickJS 返回模板号、业务键、动态字段及子项，宿主补齐静态属性、节点和事件标识。节点身份包括静态位置与祖先的模板和业务键。React 按节点 ID 协调重排。见[动态实例](src/dynamic-views.ts)。
- 键需为非空白字符串或有限数字，数字转成字符串后最多 128 个 UTF-16 代码单元。同层唯一，不同分组可复用局部键。应使用稳定业务 ID，数组下标在重排后会指向其他记录。删除一行后旧事件失效，重新插入同一个业务键会分配新的事件 ID。
- 状态支持有限数字、布尔值、字符串、稠密数组和普通记录，结构需无环，写入保持顶层类型。条件视图可以返回 `null`，结构化状态不使用 `null`。声明的模板和可写状态仍按[共享契约](../protocol/src/validate-views.ts)校验。

## 修复控件的隔离试算

控制器先检查已有效的状态、控件、读数与权限是否保留，再按活动节点和事件身份检查[新增或恢复的交互](src/repair-interactions.ts)。只探测当前可用、具有不同合法输入的 `onChange` 控件。探测输入沿用真实写入和求值流程，核对授权状态和该控件的可见值是否随输入变化。提交的是未经探测写入的候选，探测不计入真实事件序号或回放。

每次候选最多探测 8 个控件，共享 32 次附加求值与 1 秒探测预算。取消、用户写入或版本失效后终止后续试算，用户写入先行时用最新值重试。按钮、非活动面板及无其他可选值的控件需用独立交互用例验证。业务公式仍以[验收标准](../../docs/acceptance-criteria.md)为准。

## 执行预算

| 对象 | 上限 |
| --- | --- |
| [原文](../compiler/src/program.ts) | UTF-8 64 KiB |
| [快照](../protocol/src/program-input.ts) | UTF-8 256 KiB，静态模板 1024 个节点（含合成根）、64 层。展开动态视图后的树也最多 1024 个节点 |
| [状态](../protocol/src/state-data.ts)和[结构化输出](src/output-values.ts) | 各自最多 UTF-8 64 KiB、32 层与 4096 条目。动态模板号、字段和子项计入输出预算 |
| [单次 QuickJS 求值](src/quickjs.ts) | 16 MiB 内存、256 KiB 栈、100 ms 执行时限 |
| [Worker](src/worker-engine.ts) | 默认启动时限 5 秒，单个请求 1 秒。时限含通信，故障后按需重建 |

## 交互性能与等价性

[渲染模块](src/render-program.ts)将本版计算段、视图段和入口链接为一次隔离求值。已冻结版本可复用链接结果，不缓存输入、回调或求值结果。渲染入口引用节点编号，受控属性从同一份状态和导出值读取。隐藏分支的动态视图不执行。存量快照没有 `render` 时按段求值，新入口失败时拒绝该次更新。事件写入仍单独求值。QuickJS 按契约生成有界 JSON，Worker 转发文本，浏览器接收端根据原请求复核。运行时可复用该次复核结果。自定义 `ExecutionEngine` 可返回对象，由输出映射校验。两类实现都需最终整树验证和事务提交。

新版渲染的计算和可见视图共享单次执行与输出预算。视图段仍有独立词法作用域，可能重复执行脚本中的初始化。执行 `node tests/live/benchmark-render.mjs` 对照同一快照有无入口时的树、输出、状态、调用次数和中位耗时。

在仓库根目录执行 `node tests/live/benchmark-views.mjs`，用本地 QuickJS 测量 10、50、100 行列表的勾选操作，覆盖事件求值、状态校验和重建结果树。浏览器通信与绘制按[端到端性能标准](../../docs/acceptance-criteria.md#5-性能与测量方法)另测。[历史同输入对照](../../openspec/changes/archive/2026-12-27-accelerate-dynamic-interactions/verification.md)记录专项的测量与树、状态等价性结果。

运行 `pnpm test packages/runtime` 验证快照、事件、隔离及失败回滚。更换引擎时实现 `ExecutionEngine` 并复用同样的回放测试。
