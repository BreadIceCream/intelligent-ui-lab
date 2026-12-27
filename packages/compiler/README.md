# `@iui/compiler`

服务端把 [Markdown、JavaScript 与 JSX](../parser/README.md) 转成声明式界面、状态初值、事件授权与同步 JavaScript。Babel 做语法解析、作用域检查和代码生成，只有客户端 Worker 的 QuickJS 执行模型程序。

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

- `js live` 是本项目的执行标记。普通 `js`、`jsx` 和历史 `iui` 代码围栏均按字面保留。旧版源文需要迁移。既有手写 v1 程序可继续回放。
- 顶层 `const [值, setter] = useState(字面量初值)` 声明状态，名字在一条回答内保持稳定。状态由客户端管理，不需要引入 React。固定模板输入控件的 `value` 或 `checked` 直接引用该状态，`onChange` 接受对应 setter 或使用输入值的受限回调。
- 模型可使用同步 JavaScript 的函数、局部变量、循环、嵌套解构、展开、动态下标、集合和回调。方法由 QuickJS 自行解析。编译器检查[外部能力](../protocol/src/native-globals.ts)、保留字段和写入边界，不枚举标准实例方法。
- 局部数组可以排序，局部 Map 和 Set 可以累积或分组。若其他结果仍需原始顺序，请先复制。局部对象和非状态集合仅在单次计算内使用，出站时按字段契约投影为标量或稠密数组。
- 顶层 useState 接受标量、数组和普通记录字面量。容器内可写带稳定键的动态 JSX 表达式，行内控件通过事件回调写入集合，参见[动态视图](../../docs/dynamic-views.md)。事件只能直接调用已声明的 setter。执行时使用写入草稿，逐次验证类型与有限数值，所有结果校验通过后才发布。普通变量在每次执行时重新初始化。
- 已闭合损坏块和可安全裁剪的缺名声明按依赖隔离。若裁剪会影响其他计算，拒绝该候选。原生方法的接收者或参数不合规时，异常由客户端处理，保留上次有效版本。
- 可绑定属性见[共享目录](../../docs/component-reference.md)。声明为集合派生目标的属性支持数值数组、字符串数组或二维字符串数组。纯字面量数组直接写入模板，其他数组表达式生成派生绑定。动态属性在模板中使用合法样本，首次渲染前先计算并校验真实数据与整树约束。
- 静态模板和动态组件目录在编译期确定，实际行数、条件与嵌套由客户端求值。控件事件载荷保持布尔值、有限数字或字符串。容器中的文字用 `Text` 包裹。禁止任意 HTML、导入、动态求值、宿主访问及异步调用。
- 点击和变更回调可在一次操作中调用多个 setter。`action` 声明计算函数体及可写目标。事件载荷、目标、结果类型和整棵树必须同时通过检查。旧客户端会拒绝不认识的扩展字段，因此需要配套升级。
- 输入不超过 64 KiB UTF-8，树最多 1024 个节点，含合成根最多 64 层，另受协议与引擎预算约束。

## 编译接口

显式 JSX 块可以有多个并列根元素。组件仍按原序分配节点和事件标识。脚本按原始顺序执行，视图在当前已闭合的脚本集合中解析绑定。若视图先引用了后续才声明的值，流式恢复模式暂缓相应组件，独立控件照常使用。后续计算到达时用当前状态补回视图，直到终态仍缺失才报告对应诊断。此机制不重排 JavaScript 语句，也不为缺失值填入默认数据。

- `compileSource(source, answerId, protocol)` 同步校验完整文本，返回 `version: 1` 的快照。`protocol` 必须指定 `cfg`、`legacy` 或 `json`。输入异常抛出 `CompileError`，包含 `stage`、从 1 开始的 `line` 和 `message`。可定位时还提供从 1 开始的 `column`。
- `new SourceCompiler(answerId, { protocol })` 维护单条回答会话。`append(text)` 追加字符串，`finish()` 结束输入并校验所选协议，`replace(fullText, final = false)` 用给定原文修复会话。对字节流，调用方用支持流式解码的 `TextDecoder` 处理 UTF-8 分块。
- 模型流可设置 `{ protocol, recover: true }`。编译器先为原始模板预留标识，按共享元数据修正安全的静态视觉属性。边界明确的语法错误隔离到已闭合的代码块，未声明引用隔离到声明及其传递依赖。局部 JSX 错误移除相应子树和绑定，独立内容继续发布。A 协议的未闭合结构、协议外壳错误和资源超限仍会阻止本次更新。
- `diagnostics` 仅含新增的局部错误，`diagnostic` 表示全局失败。`issues` 提供服务端脚本分析结果，含原文片段，禁止直接写入诊断或生产日志。通过 `hasUnresolvedErrors` 判断当前快照是否完整。
- `source` 返回当前原文，包括暂存的尾行和语法错误的文本。超限的更新被拒收，原文保留此前接受的文本。
- `append` 和未结束的 `replace` 可在 `legacy` 中提交可解析的 JSX 前缀，在 `cfg` 和 `json` 中提交已闭合的内容块。首次出现有效内容或完成输入后发布快照。追加时，已就绪节点和事件保留其 ID。
- 每次操作同步返回 `{ snapshot }`、`{ diagnostic }` 或 `{}`。诊断阶段为 `input`、`protocol`、`parse`、`compile`、`validate`。无新有效载荷时返回 `{}`。只有发布快照才递增版本，调用方可以继续使用上一份快照和客户端状态，待修复后再应用候选快照。

在项目根目录执行 `pnpm test packages/compiler`。`native-program.test.ts` 与 `native-policy.test.ts` 验证原生计算、事件写入及权限范围。集成用例见[固定样本](../../fixtures/source.ts)。
