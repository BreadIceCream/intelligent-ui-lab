# `@iui/compiler`

服务端将 [Markdown 与 iui 源码](../parser/README.md)编译为通过 `validateProgram` 的 v1 快照。原文顺序、容器层次和状态名称直接保留。派生表达式经静态检查后生成快照的 `source`，由客户端 QuickJS 执行。

## 绑定

- `state name = JSON` 声明回答的状态初值。`derive name = 表达式` 声明派生输出。状态和输出名称须唯一，属性及派生式均引用前面已经声明的名称。派生式通过 `state.name` 读取状态。
- 组件及字面量属性沿用[共享协议](../protocol/src/types.ts)和默认值。`Box`、`Row`、`Grid`、`Card`、`List`、`Disclosure` 可以成对嵌套，也可以自闭合。成对容器可跨围栏包裹其中的 Markdown。其他组件使用自闭合标签。
- `属性={状态名}` 为协议允许的属性建立状态目标。初始模板属性取状态初值。`value={s1} onChange={s1}` 将控件的输入与输出关联到同一状态。`Checkbox` 和 `Switch` 使用 `checked`。
- `属性={派生名} fallback={JSON}` 为允许的属性建立输出目标。每个组件最多绑定一个派生属性，显式 `fallback` 与输出类型匹配，作为模板的属性值。温度示例使用 `<Value value={fahrenheit} fallback={68} unit="°F" />`。
- `<Button label="重置" onClick={s1} setTo={20} />` 在点击时向状态写入同类型的 JSON 标量。编译器为事件生成 ID。

派生式支持 JSON 数字、字符串和布尔值，括号，数值运算 `+`、`-`、`*`、`/`、`%`，数值比较 `<`、`<=`、`>`、`>=`，同类型等值比较 `===`、`!==`，布尔运算 `!`、`&&`、`||`，以及同类型分支的布尔条件式 `?:`。除法等运算的实际结果由客户端检查。输入原文上限为 64 KiB UTF-8，模板（含合成根节点）与表达式的层级上限均为 64，每条表达式最多 256 个记号。快照另受共享协议的大小及节点数限制。

## 编译接口

- `compileSource(source, answerId)` 同步校验完整文本，返回 `version: 1` 的快照。输入异常抛出 `CompileError`，包含 `stage`、从 1 开始的 `line` 和 `message`。
- `new SourceCompiler(answerId)` 维护单条回答会话。`append(text)` 追加字符串，`finish()` 结束输入并检查最后一行、围栏及容器，`replace(fullText, final = false)` 用给定原文修复会话。对字节流，调用方用支持流式解码的 `TextDecoder` 处理 UTF-8 分块。
- `source` 返回当前原文，包括暂存的尾行和语法错误的文本。超限的更新被拒收，原文保留此前接受的文本。
- `append` 和未结束的 `replace` 只提交完整的 iui 语法行，已就绪容器可以暂为空。首次出现有效内容或完成输入后发布快照。追加时，已就绪节点和事件保留其 ID。
- 每次操作同步返回 `{ snapshot }`、`{ diagnostic }` 或 `{}`。诊断阶段为 `input`、`parse`、`compile`、`validate`。无新有效载荷时返回 `{}`。只有发布快照才递增版本，调用方可以继续使用上一份快照和客户端状态，待修复后再应用候选快照。

在工作区根目录执行 `pnpm exec vitest run packages/compiler`。温度、配料、纯 Markdown 的集成示例见[源码样本](../../fixtures/source.ts)。
