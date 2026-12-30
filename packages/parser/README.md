# `@iui/parser`

[解析器](src/index.ts)按原顺序输出 Markdown、脚本和 JSX 条目。每个条目的 `line` 从 1 开始。语法错误抛出 `SourceError`，包含源文行号，可定位时还包含从 1 开始的列号。Babel 解析 JavaScript 与 JSX，组件名称、属性、作用域和权限由[编译器](../compiler/README.md)校验。

## 选择入口

模型请求必须指定协议。A（`legacy`）使用 `parseSource(source, final)`。B（`json`）和 C（`cfg`）为每条回答新建 `BlockSourceParser(protocol)`，用 `read(source, final)` 逐步传入增长的完整前缀。`read` 返回已封口的条目。当前开放 JSX 块可另用 `previewJsx()` 获取已确认子树和真实的原文边界，预览不会写入正式条目。传入可选回调 `previewJsx(mayPublish)` 可在 Babel 构造整棵语法树前合并密集检查点。`blockStart` 和 `end` 使用原文 UTF-16 偏移，`control` 和 `group` 提示已经读到完整的控件或需要完整子项的容器。

显式块另提供 `markdownDelta(cursor?)`。正文所在的块尚未闭合时，也可读取已明确属于正文的连续前缀。CFG 保留可能属于结束标记的尾部，JSON 等待转义和 UTF-16 代理对齐全。返回值包含块序号 `block`、解码后正文中的 UTF-16 起点 `offset` 和 `delta`。调用方用 `{ block, length: offset + delta.length }` 继续读取。预览读取独立于解析条目和编译版本。

B、C 的 JSX 块可包含按顺序排列的组件元素和无属性片段 `<>…</>`。片段展开为其中的组件，无需额外布局容器。块顶层和片段的直接子内容只接受元素、片段和空白。组件属性和子内容继续按组件规则校验，所有组件保留原文 UTF-16 位置。

### C · 自定义工具

工具输入使用 LF 换行，每个结束行后也有 LF。正文非空，不得包含连续的两个 @。内容块可以重复。

```text
@@md
调整数量
@@end
@@js
const [n, setN] = useState(2);
@@end
@@jsx
<Slider label="数量" value={n} onChange={setN} />
<Value value={n} />
@@end
```

### B · 严格 JSON

根对象只有一个非空的 `blocks` 数组，每个元素只有 `md`、`js`、`jsx` 中一个键，值是非空字符串。解析器按原文位置处理 JSON 转义，拒绝重复键和多余字段。

```json
{"blocks":[{"md":"调整数量"},{"js":"const [n, setN] = useState(2);"},{"jsx":"<Slider label=\"数量\" value={n} onChange={setN} />"}]}
```

### A · 混排源文

普通文本默认为 Markdown，保留原始文本及换行符。普通 `js`、`jsx`、`iui` 和波浪号围栏中的代码作为示例展示。

可执行 JavaScript 使用独占一行的三个反引号加 `js live` 开启，并用独占一行的三个反引号结束。围栏最多缩进三个空格。脚本条目的 `line` 是开始围栏所在行，`body` 包含 Babel 的 JavaScript 语句。

JSX 组件在普通围栏外独立起行，可跨行写属性、嵌套元素，或使用文字及花括号内的表达式。顶层元素最多缩进三个空格，其结束标签之后从新行继续写 Markdown 或另一个元素。JSX 条目的 `node` 是 Babel 的 JSX 元素，语法树节点位置对应原始源文。

````markdown
调整摄氏温度后，可以查看华氏温度。

```js live
const [celsius, setCelsius] = useState(20);
const fahrenheit = celsius * 1.8 + 32;
```
<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />

<Box>
  <Text>换算结果</Text>
  <Value
    value={fahrenheit}
    unit="°F"
  />
</Box>
````

## 增量解析

传入当前完整前缀，续传时令 `final` 为 `false`。A 协议的执行围栏闭合后提交脚本。三种协议都会暂存残缺的 JSX 开始标签和表达式，已解析的容器及其完整子节点可以提前出现。此时语法树中暂时缺少的结束标签以 `null` 表示。B、C 协议保留已解析的显式块，后续从上次读到的位置继续。输入结束时令 `final` 为 `true`，检查协议结构是否完整。
