# `@iui/runtime`

运行时将[程序快照](../protocol/src/types.ts)和一条回答的当前状态转换为可渲染的 UI 树。浏览器从 `@iui/runtime/browser` 导入 `WorkerEngine`。生成结束时保留控制器，离开回答时调用 `dispose()`。见[固定程序回放样本](../../fixtures/runtime.ts)。

## 快照如何提交

1. [`RuntimeController`](src/controller.ts)核对回答归属与递增版本，沿用同名且顶层类型兼容的状态。试算期间若收到新输入，按最新状态重新计算。
2. [`ExecutionEngine`](src/engine.ts)接收同步函数体、状态副本和声明的输出名。`collections` 为相应输出授权 `number[]`、`string[]`、`string[][]` 或 `option[]`。选项为同质的字符串或 `{ label, value }` 列表。状态写入使用 `data`。仅 `$ui` 具有独立的 `ui` 数据通道。
3. [Worker](src/worker-engine.ts)按回答复用并串行处理请求，[QuickJS WASM](src/quickjs.ts)每次求值创建独立客体。客体仅开放[共享清单](../protocol/src/native-globals.ts)上的同步计算能力，内建对象冻结。旧回调所需的 `Reflect.ownKeys` 也保留，模型编译入口仍禁止直接引用 `Reflect`。DOM、网络、存储、剪贴板、动态编译和模块加载都不向客体开放。
4. 宿主按声明核对[输出字段](src/output-values.ts)、类型与大小，只读取自有数据属性。直接校验客体返回的完整树，包括图表长度、表格行宽等跨字段约束。状态、节点和绑定作为同一[事务](src/materialize.ts)提交。失败时保留最近一次成功的程序和界面。

模型实验与本地导入启用 `recoverAppearance`，求值后只有已登记的可选外观字段才能恢复为默认值并记录。固定程序回放与严格评测默认关闭此选项。见[外观值处理](src/materialize.ts)。

## 事件与回调

[`RuntimeController.dispatch`](src/controller.ts) 接收用户事件，忽略过期版本。[事件入口](src/control-events.ts)核对节点、事件标识、禁用状态、活动面板和载荷。点击无需载荷，值变化使用已校验的新值。

| 绑定 | 读取 | 写入 |
| --- | --- | --- |
| 直接读取 | 站点授权的 `read` 状态 | 同一状态的直接 setter 可走快速路径，其他调用按实际写入提交 |
| 派生读取 | 程序中的计算表达式 | 静态控件需显式声明 `action` 和允许写入的 `writes` |
| 动态元素 | 程序生成的属性与稳定业务键 | 按当前实例路径重建回调并核对该站点的写入权限 |

直接绑定可通过 `prepareStateWrite` 校验并暂存新值。需要执行回调时，`evaluateActionWrite` 调用隔离引擎。两条路径都经过 `commitWrite`，用暂存状态重新渲染并复核版本，整棵树验证通过后才提交。

新编译的回调动作携带 `transaction: true`。`writes` 是宿主允许的范围，不能当成操作记录。普通回调以本回答声明的状态为界，明确的裸 setter 仅操作对应状态。初始化、渲染和创建回调不开放写入。只有在调用当前控件处理函数时才收集 `$changes`，函数式更新按草案顺序执行。宿主独立拒绝未授权键、保留键、无效类型及超预算数据。没有事务标记的历史动作仍按原声明逐键验证。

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

- QuickJS 返回完整树，包括固定节点和由局部函数创建的子项。动态 ID 由区域及祖先路径中的站点、业务键组成。[运行时](src/render-program.ts)检查身份、事件和权限，按有效实例分配动态事件 ID。
- 键需为非空白字符串或有限数字，数字转成字符串后最多 128 个 UTF-16 代码单元。同层唯一，不同分组可复用局部键。应使用稳定业务 ID，数组下标在重排后会指向其他记录。删除一行后旧事件失效，重新插入同一个业务键会分配新的事件 ID。
- 状态支持有限数字、布尔值、字符串、稠密数组和普通记录，结构需无环，写入保持顶层类型。条件视图可以返回 `null`，结构化状态不使用 `null`。站点和写入权限按[共享契约](../protocol/src/validate-program.ts)校验。

## 修复控件的隔离试算

控制器先检查已有效的状态、控件、读数与权限是否保留，再按活动节点和事件身份检查[新增或恢复的交互](src/repair-interactions.ts)。当前可用的 `onChange` 控件最多取三个不同合法输入。试算复用真实事件的载荷、写入校验和树校验，明确的执行错误、越权和超限会拒绝整个候选。

探测未改变状态、控件在探测结果中失去可用性或读数保持原值时，发布的 `RuntimeSnapshot.repairObservations` 仅记录对应的未确认观察。单个控件最多保留一项。观察随提交版本保留，仅包含固定的代码与站点或区域标识。提交使用未经探测写入的状态和树，探测不计入实际事件序号或回放。

每次候选最多探测 8 个控件，共享 32 次附加求值与 1 秒探测预算。取消、用户写入或版本失效后终止后续试算，用户写入先行时用最新值重试。按钮、非活动面板及无其他可选值的控件需用独立交互用例验证。业务公式仍以[验收标准](../../docs/acceptance-criteria.md)为准。

## 执行预算

| 对象 | 上限 |
| --- | --- |
| [原文](../compiler/src/program.ts) | UTF-8 64 KiB |
| [快照](../protocol/src/program-input.ts) | UTF-8 256 KiB，最多 1024 个固定站点 |
| [状态](../protocol/src/state-data.ts)和[结构化输出](src/output-values.ts) | 各自最多 UTF-8 64 KiB、32 层与 4096 条目。普通命名输出总计最多 64 KiB |
| [完整界面](src/engine.ts) | 单独最多 256 KiB，传输数据最多 16384 条目。组件树最多 1024 个节点、64 层，含合成根 |
| [单次 QuickJS 求值](src/quickjs.ts) | 16 MiB 内存、256 KiB 栈、100 ms 执行时限 |
| [Worker](src/worker-engine.ts) | 默认启动时限 5 秒，单个请求 1 秒。时限含通信，故障后按需重建 |

## 交互性能与等价性

[渲染模块](src/materialize.ts)把程序、当前状态和输出声明一起交给引擎。一次渲染只调用一次 QuickJS。交互回调单独求值，成功后再试算整棵树。宿主验证数据，按同一父级内的稳定身份协调，再原子发布。旧版程序、缺失输出或权限不符都会拒绝提交，保留最近有效版本。

执行 `node tests/live/benchmark-render.mjs` 测量 0、1 和 4 组列表的程序大小、调用次数和本机更新耗时。每次更新用独立公式核对读数和列表。

在仓库根目录执行 `node tests/live/benchmark-views.mjs`，用本地 QuickJS 测量 10、50、100 行列表的勾选操作，覆盖事件求值、状态校验和重建结果树。浏览器通信与绘制按[端到端性能标准](../../docs/acceptance-criteria.md#5-性能与测量方法)另测。[历史同输入对照](../../openspec/changes/archive/2026-12-27-accelerate-dynamic-interactions/verification.md)记录专项的测量与树、状态等价性结果。

运行 `pnpm test packages/runtime` 验证快照、事件、隔离及失败回滚。更换引擎时实现 `ExecutionEngine` 并复用同样的回放测试。
