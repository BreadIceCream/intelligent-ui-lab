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
- 顶层 `const [值, setter] = useState(字面量初值)` 声明标量、数组或普通记录状态，名称在一条回答内保持稳定。固定模板的输入控件将 `value` 或 `checked` 绑定到对应状态，`onChange` 使用 setter 或受限回调。动态行内控件可用回调修改集合中的记录。状态的保留与提交规则见[动态视图与结构化状态](../runtime/README.md#动态视图与结构化状态)。
- 同步 JavaScript 支持局部变量、函数、循环、嵌套解构、展开、动态下标与集合。编译器检查[可用全局能力](../protocol/src/native-globals.ts)、保留字段和写入边界。实例方法查找、调用、类型转换和异常由 QuickJS 处理。局部数组可原地排序，局部 `Map` 与 `Set` 可用于累积和分组，最终输出须符合声明的纯数据类型。输入禁止任意 HTML、导入、动态求值、宿主访问和异步调用。
- 可绑定属性见[组件属性参考](../../docs/component-reference.md)。集合派生目标包含 `number[]`、`string[]`、`string[][]` 和 `option[]`。选项集合可由字符串，或同质的 `{ label, value }` 记录组成。字面量写入模板，其他表达式生成派生绑定，运行时用计算结果替换占位值并验证整树。动态组件及允许的属性在编译期确定，实际行数与条件由运行时求值。容器中的文字由 `Text` 包裹。
- 控件事件载荷支持布尔值、有限数字、字符串、`RangeSlider` 的有序数值对和 `MultiSelect` 的字符串数组。点击事件没有载荷。回调可直接调用多个已声明的 setter，`action` 记录函数体和允许写入的状态，运行时负责事务提交。
- 源文上限为 64 KiB UTF-8，模板最多 1024 个节点，含合成根最多 64 层。动态结果与引擎还有各自的[运行时预算](../runtime/README.md)。

## 编译接口

- `compileSource(source, answerId, protocol)` 严格校验完整文本，返回 `version: 1` 的快照。`protocol` 取 `cfg`、`legacy` 或 `json`。输入异常抛出 `CompileError`，包含 `stage`、`message`、从 1 开始的 `line` 和可选的 `column`。诊断阶段为 `input`、`protocol`、`parse`、`compile`、`validate`。
- `new SourceCompiler(answerId, { protocol, recover })` 维护单条回答。`append(text)` 追加字符串，`finish()` 收尾，`replace(fullText, final = false)` 更新有效源文并重新验证。`source` 保留已接收的原文，包括语法错误和暂存的尾部。超限的更新不进入 `source`。调用方使用流式 `TextDecoder` 解码 UTF-8 字节。
- 每次调用同步返回 `CompileResult`。`snapshot` 是新快照，只有发布时才增加版本。`diagnostics` 记录新出现的局部问题，可与快照或 `repairs` 一起返回。`diagnostic` 表示本次候选被拒，并可能附 `suspended: true`。无变化时可以返回空对象。`issues` 与 `repairTargets(final)` 供服务端分析，可能含原文，不应写入面向用户的诊断或生产日志。`hasUnresolvedErrors` 表示仍有局部问题待处理。

## 流式恢复

恢复仅在 `recover: true` 的会话中启用。A 可以提交可解析的 JSX 前缀，B、C 提交完整块。脚本按原始顺序编译，节点与事件从原文位置预留标识。引用后续声明的组件先等待，独立控件可继续发布。像 `Tabs` 这样依赖完整子项的容器整体等待，直到内容闭合且依赖就绪。后续快照沿用已就绪节点的标识，客户端据此保留交互状态。

按共享元数据修正常见的静态外观错误并生成 `repairs`。已闭合的损坏代码块及可安全裁剪的缺名声明按依赖隔离。若裁剪会改变已审计的其他计算，本次快照挂起，保留原文与已审计的初值供服务端复核，页面沿用上次有效版本。

已成块的特定对象字段引用错误可在生成中给出 `reference` 候选，替换名限于最多 32 个先行声明的状态名，服务端可放弃修复。其他可识别的表达式缺名等待流末再判断。局部 JSX 错误可隔离相应子树和事件。协议外壳错误、流末未闭合结构和资源超限阻止候选发布。 [依赖分析](src/dependencies.ts) · [最小修复目标](src/repair-targets.ts)

在项目根目录执行 `pnpm test packages/compiler`。`native-program.test.ts` 与 `native-policy.test.ts` 验证原生计算、事件写入及权限范围。集成用例见[固定样本](../../fixtures/source.ts)。
