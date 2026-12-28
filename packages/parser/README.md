# `@iui/parser`

`parseSource(source, final)` 按原顺序返回 Markdown、脚本和 JSX 条目。每个条目的 `line` 从 1 开始。语法错误抛出 `SourceError`，其中 `line` 指向源文行。

## 选择入口

模型请求必须指定协议。A 使用 `parseSource`，C、B 使用 `BlockSourceParser`，结果都是有顺序和源码位置的内容项。显式块不会先拼回混排文本。两个显式协议只在完整块可用时提交程序，不等整个回答关闭。`markdownDelta` 可额外读取当前正文的安全前缀，游标记录块序号与已消费的 UTF-16 长度。它不修改已解析项、编译版本或错误位置。脚本和 JSX 的语法仍由 Babel 解析。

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

根对象只有一个非空的 blocks 数组，每个元素只有 md、js、jsx 中一个键，值是非空字符串。解析器按原文位置处理 JSON 转义，拒绝重复键和多余字段。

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

执行块中的 JavaScript、组件名称及属性由编译器按项目支持的语法和组件目录校验。

## 增量解析

每次传入当前完整前缀，续传时令 `final` 为 `false`。执行围栏完整闭合后提交脚本。残缺的 JSX 开始标签和表达式会暂存，已解析的容器及其完整子节点可以提前出现。此时语法树中暂时缺少的结束标签以 `null` 表示。结束时令 `final` 为 `true`，检查执行围栏与 JSX 是否闭合。
