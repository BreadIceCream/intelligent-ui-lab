# `@iui/compiler`

服务端把 [Markdown、JavaScript 与 JSX](../parser/README.md)编译为通过共享校验的程序快照。Babel 解析源码、遍历纯表达式并生成计算函数体。编译器显式校验变量作用域、可读字段、可调用方法以及事件可写入的状态。只有客户端隔离引擎会执行这些计算。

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
- 顶层 `const [值, setter] = useState(标量初值)` 声明状态，名字在一条回答内保持稳定。状态由客户端管理，不需要引入 React。输入控件的 `value` 或 `checked` 直接引用该状态，`onChange` 接受对应 setter 或使用输入值的受限回调。
- 数据运算由 [内建能力表](src/data-intrinsics.ts) 描述，原生行为由 QuickJS 提供。模型指令、编译器和执行辅助代码共用同一份分类。升级引擎时先运行 `data-intrinsics.test.ts` 对比四类原型的自有函数。新增方法必须明确分类，避免升级依赖时隐式开放权限。
- 纯回调可以使用同一作用域内声明的函数、箭头函数、标量转换及已允许的 Math 静态方法。遵循词法遮蔽。数组方法使用只读操作，例如以 `toSorted` 生成新的排序结果，不能原地 `sort`。集合字面量须连续，不能用展开操作。
- 顶层及局部 const 和纯函数参数共用浅层绑定规则。支持跳项、对象别名与静态自有字段，初始化表达式只求值一次。事件参数和函数式 setter 仍限简单标识符，状态只由顶层 useState 声明。
- 已审计接收者与实参的不可用数据方法可按声明隔离，连同传递依赖暂缓发布。越权调用及超限始终拒绝。运行时输入类型不正确、求值失败或输出不合约时，由客户端拒绝候选并保留上一版。
- 可绑定属性见[共享目录](../../docs/component-reference.md)。声明为集合派生目标的属性支持数值数组、字符串数组或二维字符串数组。纯字面量数组直接写入模板，其他数组表达式生成派生绑定。动态属性在模板中使用合法样本，首次渲染前先计算并校验真实数据与整树约束。
- 组件结构在编译期确定。状态和事件保持布尔值、有限数字或字符串。容器中的文字用 `Text` 包裹。禁止任意 HTML、导入、动态求值、宿主访问及异步调用。
- 点击和变更回调可在一次操作中调用多个 setter。`action` 声明计算函数体及可写目标。事件载荷、目标、结果类型和整棵树必须同时通过检查。旧客户端会拒绝不认识的扩展字段，因此需要配套升级。
- 输入不超过 64 KiB UTF-8，树最多 1024 个节点，含合成根最多 64 层，另受协议与引擎预算约束。

## 编译接口

- `compileSource(source, answerId, protocol)` 同步校验完整文本，返回 `version: 1` 的快照。`protocol` 必须指定 `cfg`、`legacy` 或 `json`。输入异常抛出 `CompileError`，包含 `stage`、从 1 开始的 `line` 和 `message`。可定位时还提供从 1 开始的 `column`。
- `new SourceCompiler(answerId, { protocol })` 维护单条回答会话。`append(text)` 追加字符串，`finish()` 结束输入并校验所选协议，`replace(fullText, final = false)` 用给定原文修复会话。对字节流，调用方用支持流式解码的 `TextDecoder` 处理 UTF-8 分块。
- 模型流可设置 `{ protocol, recover: true }`。编译器先为原始模板预留标识，按共享元数据修正安全的静态视觉属性。边界明确的语法错误隔离到已闭合的代码块，未声明引用隔离到声明及其传递依赖。局部 JSX 错误移除相应子树和绑定，独立内容继续发布。A 协议的未闭合结构、协议外壳错误和资源超限仍会阻止本次更新。
- `diagnostics` 仅含新增的局部错误，`diagnostic` 表示全局失败。`issues` 提供服务端脚本分析结果，含原文片段，禁止直接写入诊断或生产日志。通过 `hasUnresolvedErrors` 判断当前快照是否完整。
- `source` 返回当前原文，包括暂存的尾行和语法错误的文本。超限的更新被拒收，原文保留此前接受的文本。
- `append` 和未结束的 `replace` 可在 `legacy` 中提交可解析的 JSX 前缀，在 `cfg` 和 `json` 中提交已闭合的内容块。首次出现有效内容或完成输入后发布快照。追加时，已就绪节点和事件保留其 ID。
- 每次操作同步返回 `{ snapshot }`、`{ diagnostic }` 或 `{}`。诊断阶段为 `input`、`protocol`、`parse`、`compile`、`validate`。无新有效载荷时返回 `{}`。只有发布快照才递增版本，调用方可以继续使用上一份快照和客户端状态，待修复后再应用候选快照。

在工作区根目录执行 `pnpm exec vitest run packages/compiler`。其中 `expression-parity.test.ts` 使用内部 `compileItems` 的 `legacy` 模式，对照手写和 Babel 表达式翻译在 QuickJS 中的初值、交互和失败边界。温度、配料、纯 Markdown 的集成示例见[源码样本](../../fixtures/source.ts)。
