# `@iui/compiler`

服务端把 [Markdown、JavaScript 与 JSX](../parser/README.md)编译为通过共享校验的程序快照。Babel 负责语法分析，Server 静态检查并生成计算函数体。只有客户端隔离引擎会执行这些计算。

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

## 源文和执行边界

- `js live` 是本项目的执行标记。普通 `js`、`jsx` 和历史 `iui` 代码围栏均按字面保留。旧版源文需要迁移。既有手写 v1 程序可继续回放。
- 顶层 `const [值, setter] = useState(标量初值)` 声明状态，名字在一条回答内保持稳定。状态由客户端管理，不需要引入 React。输入控件的 `value` 或 `checked` 直接引用该状态，`onChange` 接受对应 setter 或使用输入值的受限回调。
- 局部常量、纯函数、数组的 `filter`、`map`、`reduce` 可参与同步计算。支持使用 JSX 属性表达式和文本插值。可绑定属性见[共享目录](../../docs/component-reference.md)。模板使用目录中的合法样本值，首次渲染前先计算并复核真实属性。
- 组件结构在编译期确定。数组可用于计算，状态和输出仍限布尔值、有限数字与字符串。容器中的文字用 `Text` 包裹。禁止任意 HTML、导入、动态求值、宿主访问及异步调用。
- 点击和变更回调可在一次操作中调用多个 setter。`action` 声明计算函数体及可写目标。事件载荷、目标、结果类型和整棵树必须同时通过检查。旧客户端会拒绝不认识的扩展字段，因此需要配套升级。
- 输入不超过 64 KiB UTF-8，树最多 1024 个节点，含合成根最多 64 层，另受协议与引擎预算约束。

## 编译接口

- `compileSource(source, answerId)` 同步校验完整文本，返回 `version: 1` 的快照。输入异常抛出 `CompileError`，包含 `stage`、从 1 开始的 `line` 和 `message`。
- `new SourceCompiler(answerId)` 维护单条回答会话。`append(text)` 追加字符串，`finish()` 结束输入并检查最后一行、围栏及容器，`replace(fullText, final = false)` 用给定原文修复会话。对字节流，调用方用支持流式解码的 `TextDecoder` 处理 UTF-8 分块。
- `source` 返回当前原文，包括暂存的尾行和语法错误的文本。超限的更新被拒收，原文保留此前接受的文本。
- `append` 和未结束的 `replace` 只提交就绪的 Markdown、已闭合的执行块和可解析的 JSX 前缀，已就绪容器可以暂为空。首次出现有效内容或完成输入后发布快照。追加时，已就绪节点和事件保留其 ID。
- 每次操作同步返回 `{ snapshot }`、`{ diagnostic }` 或 `{}`。诊断阶段为 `input`、`parse`、`compile`、`validate`。无新有效载荷时返回 `{}`。只有发布快照才递增版本，调用方可以继续使用上一份快照和客户端状态，待修复后再应用候选快照。

在工作区根目录执行 `pnpm exec vitest run packages/compiler`。温度、配料、纯 Markdown 的集成示例见[源码样本](../../fixtures/source.ts)。
