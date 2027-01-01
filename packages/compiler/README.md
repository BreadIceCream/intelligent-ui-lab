# `@iui/compiler`

把[解析条目](../parser/README.md)转换为[程序快照](../protocol/src/types.ts)。Babel 提供语法树、词法作用域和代码生成，编译器负责组件映射、依赖、身份和写入授权。计算由[客户端运行时](../runtime/README.md)在 QuickJS 中执行。

## 例子

下面的 A 组源文可分三段提交。先通过已到达的滑块修改输入，再发布换算和结果。原文中的节点位置与状态名称保持稳定，客户端可以沿用已填写的值。

````markdown
# 温度换算

```js live
const [c, setC] = useState(20);
```
<Slider label="摄氏温度" value={c} onChange={setC} />

```js live
const f = c * 1.8 + 32;
```
<Box>
  <Value value={f} unit="°F" />
  <Button onClick={() => setC(20)}>重置</Button>
</Box>
````

## 源文和执行边界

- 第二版快照的 `source` 是完整 JavaScript 函数体。顶层 `const [值, setter] = useState(字面量初值)` 声明状态。`states` 提供初值。每轮渲染只运行一次脚本，返回 `outputs` 中声明的值与 `$ui` 完整树。静态节点、Markdown 和动态 JSX 共用[组件工厂](src/render-program.ts)。
- [编译计划](src/program.ts)中的模板、字段映射与视图位置用于编译、流式预览和审核。只有原编译器持有的快照能通过 `inspectPlan` 取得计划。JSON 往返后仍可独立执行程序，不能再用它代替服务端审核依据。
- 组件属性表达式直接编入程序。字段可取标量、`number[]`、`string[]`、`string[][]` 或 `option[]`，由[组件契约](../../docs/component-reference.md)决定。例如 `BarChart.values` 可绑定 `[64, rate]`，`Table.rows` 可绑定 `series.map(item => [item.name, String(item.score)])`。固定数值字段的纯数字字面量算式经结构与预算检查后由 Babel 静态求值。
- `bindings` 描述控件事件及授权写入。直接 setter 绑定对应的状态。读值和写入授权相互独立。回调的 `action.writes` 声明权限上限，`$changes` 返回本次实际写入。同步事件允许内联、引用函数、对象方法、闭包或工厂返回值。事务动作将本次写入单独返回。声明范围限制可提交的键，不预测实际调用路径。修复审核限定可编辑范围并保留未授权的动作。见[事件与回调](../runtime/README.md#事件与回调)。
- [动态 JSX 编译](src/dynamic-view.ts)把容器内的表达式转为组件工厂调用。执行时决定实际行数、顺序和条件。JS 块中的 JSX 转为受控句柄，允许在脚本中先准备好列表再交给容器。实际产生的子项在运行时核对站点、键和组件契约。函数体内的 JSX 保留原文定位，独立 JSX 块的局部修复策略不直接用于函数体。普通 JSX、动态模板和局部恢复共用 Shared 的 `jsxFields`。
- 同步代码可用局部变量、函数、循环、解构、集合和动态下标。编译器校验[全局能力](../protocol/src/native-globals.ts)、保留字段与写入边界。模块、宿主访问、任意 HTML、动态求值和异步调用不在授权内。函数调用、成员查找与类型转换由 QuickJS 处理。源文、快照和执行上限见[执行预算](../runtime/README.md#执行预算)。

## 编译接口

- `compileSource(source, answerId, protocol)` 严格校验完整源文，生成 `version: 1` 的快照。`protocol` 必须是 `cfg`、`legacy` 或 `json`。输入错误抛出 `CompileError`，含 `stage`、`message`、从 1 开始的 `line` 以及可选的 `column`。
- `new SourceCompiler(answerId, { protocol, recover })` 维护一条回答。`append(text)` 在原文末尾追加字符串，`finish()` 严格核对收尾，`replace(fullText, final = false)` 验证整份有效源文。调用方负责以流式 `TextDecoder` 解码字节，超限输入不进入 `source`。
- 增量更新同步返回 `CompileResult`。`snapshot` 只在发布新程序时增加版本，可附 `repairs` 和新出现的 `diagnostics`。`diagnostic` 表示本次候选被拒，`suspended` 表示经审计的缺名冲突仍可等待修复。无变化时返回空对象。服务通过 `issues`、`repairPlan(final)`、`repairTargets(final)` 和 `hasUnresolvedErrors` 获取计划与状态。诊断类别由错误发生点填写到 `reason.code`。公开提示用类别查找固定文案，只引用组件契约中的属性与选项，并保留原文行列。

## 流式恢复

[子树发布](src/jsx-previews.ts)允许三种协议逐步显示依赖已就绪的 JSX。依赖后续声明的组件暂缓，`Tabs` 等需要完整直接子项的容器等到闭合再核对。节点与事件从原文位置预留身份。开放块的临时标签只帮助解析，不扩大正式位置和编辑授权。B、C 同一块尾部出错时，恢复模式能保留已发布的子树和独立后文。A 无法确定错误闭合的边界时停止编译。正式封口复核实际源文。原文仅追加、解析结果等价且上一版无隔离或修复的 A 组会话可以复用编译结果。

`recover: true` 启用诊断后的局部恢复。编译器按[属性规则](src/attributes-recovery.ts)修正可唯一判定的静态外观问题。对已闭合的坏语句和 JSX 按依赖隔离，隔离会改变已审计的计算时挂起候选。权限审计通过后，跨块重复声明以 `declarationConflict` 标记，并由服务端停止后续发布。

### 修复定位与复核

| 位置 | 处理条件 |
| --- | --- |
| [未解析引用](src/reference-sites.ts)与[引用编辑](src/reference-edits.ts) | Babel 绑定确定读取位置与可见状态。完整静态字段可在流中单独定位，普通或延迟读取等到收尾。独立缺名允许模型在可见只读绑定和获准的标量字面量中选择，关联简写按原键序配对，无关属性保留 |
| [缺失的末尾操作数](src/repair-targets.ts) | 对已闭合计算块中可定位的缺口，`required` 记录必须原位保留的依赖，`available` 列出可供选择的值名。允许补入只读标量名称或标量字面量，保留原运算与依赖顺序。候选名称不包含 setter，也不附带状态值 |
| [独立单选](src/option-edits.ts) | 收尾确认初始短标识只服务于一个单选控件，选项为 2–16 个唯一字符串，其他写入只重置到该标识。模型可以选择已有标签或放弃，服务端只重建选项映射，维持标签顺序与初值 |
| [完整 JSX 或独立计算](src/unit-targets.ts) | 无精确策略时评估完整单元。边界、上下文和权限可限定即可提出申请。已声明但受阻的上游提供者先恢复。动态行只开放故障元素，保护外层作用域、局部变量和业务键 |
| [调用与写入](src/dependency-effects.ts) | 仅依据可证明的局部声明边界隔离。若可能触及已有可变数据或外部闭包，则保留原程序，不追踪调用链猜测副作用 |

[候选复核](src/unit-contract.ts)检查叶节点、文字、有效绑定、词法遮蔽及外部影响。叶节点默认受保护，仅可合并允许装饰且无文案、交互和动态依赖的实例。[绑定证据](src/binding-evidence.ts)独立验证每个字段，避免用第一条错误代替读写授权。新状态须和替换一起提交，不能捕获其他单元的自由引用。修复范围以原文区间定位，保持无关节点的稳定身份。请求预算与候选提交见[服务端局部修复](../../apps/server/README.md#局部修复)。

在项目根目录运行 `pnpm test packages/compiler`。集成场景见[固定样本](../../fixtures/source.ts)，历史 `iui` 执行围栏的兼容规则见[混排源文](../parser/README.md#a--混排源文)。
