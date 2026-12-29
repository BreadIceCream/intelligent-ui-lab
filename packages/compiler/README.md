# `@iui/compiler`

服务端把 [Markdown、JavaScript 与 JSX](../parser/README.md) 转成含界面模板、状态初值、输出映射和事件授权的[程序快照](../protocol/src/types.ts)。Babel 提供语法树、作用域分析和代码生成。编译器利用这些能力检查权限与组件契约，分配稳定标识，并将动态 JSX 转成项目的工厂调用。页面上的程序由客户端 Worker 中的 QuickJS 求值，React 渲染已校验的节点。

## 例子

下列文本可以按三个片段依次送入会话。在滑块到达时修改数值，随后补上计算与结果节点。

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

图表和表格也可以显示随状态变化的集合。例如，`values` 可以混用字面量和计算值，`rows` 可以引用纯函数和 `map` 生成的二维字符串数组。

````markdown
```js live
const [bonus, setBonus] = useState(8);
const rate = 64 + bonus;
const series = [{ name: "基线", score: 64 }, { name: "当前", score: rate }];
const rows = series.map(item => [item.name, String(item.score)]);
```
<Slider label="加成" value={bonus} onChange={setBonus} />
<BarChart label="解决率" labels={["基线", "当前"]} values={[64, rate]} />
<Table caption="解决率明细" columns={["方案", "得分"]} rows={rows} />
````

## 源文和执行边界

- A 协议用 `js live` 标记执行块，普通 `js`、`jsx` 和历史 `iui` 围栏作为代码示例。含旧式执行围栏的源文需要改用现行语法。既有手写 `version: 1` 快照可通过固定回放入口加载。
- 顶层 `const [值, setter] = useState(字面量初值)` 声明标量、数组或普通记录状态，名称在一条回答内保持稳定。输入控件的 `value` 或 `checked` 可以直接读状态，也可以读变量或表达式。直接绑定沿用原状态校验。派生读取会沿 Babel 词法绑定核对状态依赖，写入必须另有授权。`onChange` 接收一个新值，使用 setter 或受限回调。动态行内控件可用回调修改集合中的记录。状态的保留与提交规则见[动态视图与结构化状态](../runtime/README.md#动态视图与结构化状态)。
- 同步 JavaScript 支持局部变量、函数、循环、嵌套解构、展开、动态下标与集合。编译器检查[可用全局能力](../protocol/src/native-globals.ts)、保留字段和写入边界。实例方法查找、调用、类型转换和异常由 QuickJS 处理。局部数组可原地排序，局部 `Map` 与 `Set` 可用于累积和分组，最终输出须符合声明的纯数据类型。输入禁止任意 HTML、导入、动态求值、宿主访问和异步调用。
- 可绑定属性见[组件属性参考](../../docs/component-reference.md)。集合派生目标包含 `number[]`、`string[]`、`string[][]` 和 `option[]`。选项集合可由字符串，或同质的 `{ label, value }` 记录组成。字面量写入模板，其他表达式生成派生绑定，运行时用计算结果替换占位值并验证整树。动态组件及允许的属性在编译期确定，实际行数与条件由运行时求值。容器中的文字由 `Text` 包裹。
- 控件事件载荷支持布尔值、有限数字、字符串、`RangeSlider` 的有序数值对和 `MultiSelect` 的字符串数组。点击事件没有载荷。回调可直接调用多个已声明的 setter，`action` 记录函数体和允许写入的状态，运行时负责事务提交。
- 源文上限为 64 KiB UTF-8，模板最多 1024 个节点，含合成根最多 64 层。动态结果与引擎还有各自的[运行时预算](../runtime/README.md)。

## 编译接口

- `compileSource(source, answerId, protocol)` 严格校验完整文本，返回 `version: 1` 的快照。`protocol` 取 `cfg`、`legacy` 或 `json`。输入异常抛出 `CompileError`，包含 `stage`、`message`、从 1 开始的 `line` 和可选的 `column`。诊断阶段为 `input`、`protocol`、`parse`、`compile`、`validate`。
- `new SourceCompiler(answerId, { protocol, recover })` 维护单条回答。`append(text)` 追加字符串，`finish()` 收尾，`replace(fullText, final = false)` 更新有效源文并重新验证。`source` 保留已接收的原文，包括语法错误和暂存的尾部。超限的更新不进入 `source`。调用方使用流式 `TextDecoder` 解码 UTF-8 字节。
- 每次调用同步返回 `CompileResult`。`snapshot` 是新快照，只有发布时才增加版本。`diagnostics` 记录新出现的局部问题，可与快照或 `repairs` 一起返回。`diagnostic` 表示本次候选被拒，并可能附 `suspended: true`。无变化时可以返回空对象。`issues`、`repairPlan(final)` 与 `repairTargets(final)` 供服务端分析。修复计划在同一编译边界复用，包含可编辑目标和跳过原因。这些对象可能含原文，不应写入面向用户的诊断或生产日志。`hasUnresolvedErrors` 表示仍有局部问题待处理。

## 流式恢复

恢复仅在 `recover: true` 的会话中启用。A 可以提交可解析的 JSX 前缀，B、C 提交完整块。脚本按原始顺序编译，节点与事件从原文位置预留标识。引用后续声明的组件先等待，独立控件可继续发布。像 `Tabs` 这样依赖完整子项的容器整体等待，直到内容闭合且依赖就绪。后续快照沿用已就绪节点的标识，客户端据此保留交互状态。

按共享元数据修正常见的静态外观错误并生成 `repairs`。已闭合的损坏代码块及可安全裁剪的缺名声明按依赖隔离。若裁剪会改变已审计的其他计算，本次快照挂起，保留原文与已审计的初值供服务端复核，页面沿用上次有效版本。

跨块重复声明仍是编译错误。权限审计通过后，从 Babel 的声明绑定取得对应语句的位置。恢复模式在失败结果中另附 `declarationConflict`，由流会话决定保留现有界面并停止发布。没有这一标记的致命错误保持原有终止规则。

[引用定位](src/reference-sites.ts)利用 Babel 的绑定与原文位置记录每个未解析读取，依赖关系另按名称去重。已闭合的静态字段可在生成中提出修复，调用、数组和条件等外层结构不决定资格。延迟执行和普通数据读取等到收尾判断。单项缺失的数值表达式直接使用原声明的初始化节点和原文坐标。无法证明可安全裁剪的调用仍暂停发布。读取点若是静态对象的字段值，外层容器上的操作不自动赋予该字段调用或写入权限。直接取值后调用、动态选键和可能覆盖字段的展开仍不授权。

[编辑授权](src/reference-edits.ts)区分单一引用与关联简写。单一引用由模型从可见的前置状态中选择，最多提供 32 个名称。关联简写可返回局部属性代码，复核时只允许保留键序的显式映射和相邻配对。不相邻片段保留中间原文，按组提交。无授权时保留诊断。不可通过声明、调用、事件、计算键或写入扩展权限。局部 JSX 错误可隔离相应子树和事件。协议外壳错误、流末未闭合结构和资源超限阻止候选发布。

[通用单元](src/unit-targets.ts)复用语法树、作用域、已有组件契约和隔离信息。对每个仍被隔离的独立故障，优先选择精确范围，否则定位完整的 JSX 子树或可隔离的独立 `const` 计算。原片段只需能确定编辑边界、可发送的上下文和权限。无需预先登记错误、推断修法或让原始绑定通过候选检查。动态行只开放局部元素，外部结构、局部变量和业务键受保护。JSX 可读取已经到达的后置声明，初始化表达式仍保留原来的声明顺序。专用授权刻意排除的敏感字段或歧义单选，不能扩大到外层后绕过。

普通 JSX、动态模板和局部恢复都读取 Shared 的 `jsxFields`。静态树特有的字段不进入模型目录。叶节点默认受保护。只有契约标注 `allowDecorative`，且实例不带文案、动作或动态依赖时，嵌套装饰才可合并。复核和修复上下文共用同一份类型计数。

[正常编译与审核](src/control-binding.ts)共用状态类型、词法依赖、事件参数和写集合检查。[原始字段](src/binding-evidence.ts)独立验证，只有已确认有效的绑定才受保护。第一条错误可能来自其他属性，不能用来推断剩余字段的正确性。`scope.fixedProps` 只发送这些控件的类型和字段名，复核时用同一份记录比较语法树。字段原文保留在单元内。需要新状态或本身损坏的绑定不会因这份清单被锁定。

[作用域索引](src/repair-scope.ts)保留已声明的词法名及局部遮蔽。若声明因缺名或语法错误被隔离，优先处理可以定位的提供者。多个错误共用一个动态表达式时，[按站点复核](src/view-recovery.ts)可定位其中相互独立的元素。预检保留外层作用域，候选还要回到完整原文重编。

[候选复核](src/unit-contract.ts)检查原控件和有意义的内容能否保留、绑定是否可见、新声明是否与已有作用域冲突、是否引入外部副作用。新增的局部状态与控件同时提交，不能捕获其他已到达单元中的自由引用。局部形参、静态对象键和同名文本由 Babel 作用域区分。修复子树由[身份分配器](src/identity.ts)独立编号，无关兄弟节点仍沿用原文为其保留的编号。任意多语句坏块、未知权限、动态写入范围不清或不能确认完整边界的输入仍会隔离。通用 JavaScript 的执行语义由 QuickJS 提供。

[调用与写入分析](src/dependency-effects.ts)只在存在缺名时收集事实。同一函数只扫描一次，分别判断移除受阻语句的影响，以及恢复后能否显式写入已有数据。后者标记为 `writesExistingData`，由服务端在请求前和合并时复核。分析覆盖可解析的本地函数与简单常量别名，不推断任意参数、调用返回值和第三方方法的效果。

固定数值属性允许用纯数值字面量算式表示常量。先检查节点预算和算式结构，再使用 Babel 静态求值。结果须有限且满足字段约束。绑定变量、成员访问与函数调用不在此范围内。可动态绑定字段仍由 QuickJS 计算。

[单选标识修复](src/option-edits.ts)在收尾时核对状态的全部读取和写入。仅限独立绑定、初始值为短标识、选项为 2–16 个唯一纯字符串的控件。重置只能写回同一标识。模型仅能选择现有标签，解析后只替换选项数组。不能把所选标签当作可执行代码。

在项目根目录执行 `pnpm test packages/compiler`。`native-program.test.ts` 与 `native-policy.test.ts` 验证原生计算、事件写入及权限范围。集成用例见[固定样本](../../fixtures/source.ts)。
