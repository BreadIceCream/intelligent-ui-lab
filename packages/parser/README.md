# `@iui/parser`

[解析器](src/index.ts)按原顺序输出 Markdown、脚本和 JSX 条目，JavaScript 与 JSX 语法由 Babel 解析。每个条目的 `line` 从 1 开始。`SourceError` 含原文行号和可定位的列号，行列从 1 开始，原文区间用 UTF-16 偏移。组件、作用域与权限由[编译器](../compiler/README.md)校验。

## 选择入口

| 组别 | `protocol` | 入口 |
| --- | --- | --- |
| A | `legacy` | `parseSource(source, final)` |
| B | `json` | `new BlockSourceParser('json')` |
| C | `cfg` | `new BlockSourceParser('cfg')` |

每次传入当前的完整源文前缀，并在输入结束时设 `final = true`。B、C 每轮新建一个解析器，用 `read(source, final)` 保留并返回已读完的内容块。从中途修改原文时应重新解析。

### A · 混排源文

Markdown 保留原始文本及换行。执行块以独立的三个反引号加 `js live` 开始，以独立的三个反引号结束。普通 `js`、`jsx`、历史 `iui` 和波浪号围栏只展示代码。需要执行的旧 `iui` 源文须改用 `js live`。执行围栏和顶层 JSX 最多缩进三个空格。组件需在普通围栏外独立起行，结束后另起一行继续写 Markdown 或 JSX。

````markdown
调整数量

```js live
const [n, setN] = useState(2);
```
<Slider label="数量" value={n} onChange={setN} />
<Value value={n} />
````

### B · 严格 JSON

根对象只含非空的 `blocks` 数组。每项只含 `md`、`js` 或 `jsx` 中一个键，值为非空字符串。解析器拒绝重复键和多余字段，解码字符串时保留与源文转义位置的对应关系。

```json
{"blocks":[{"md":"调整数量"},{"js":"const [n, setN] = useState(2);"},{"jsx":"<Slider label=\"数量\" value={n} onChange={setN} />\n<Value value={n} />"}]}
```

### C · 自定义工具

各块以 `@@md`、`@@js` 或 `@@jsx` 起行，非空正文后以 `@@end` 结束，正文不含连续两个 `@`。使用 LF 换行，最后也需要 LF。内容块可重复。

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

## 增量解析

三组都等待执行块闭合才解析脚本。JSON 与 CFG 的 JSX 块允许并列元素和无属性片段 `<>…</>`，块顶层及片段的直属子内容只允许组件、片段和空白。片段展开后保留组件的原文位置。

已解析容器可临时补齐结束标签供 Babel 构造语法树，再把临时结束标签清除并恢复原文位置。A 的临时闭合节点可能出现在 `parseSource` 的返回值，B、C 通过 `previewJsx(mayPublish?)` 读取开放块的可解析子树，正式条目仍等块封口。预览的 `blockStart`、`end` 是原文 UTF-16 偏移。`mayPublish` 可在构造语法树前使用边界及 `control`、`group` 提示合并密集检查点。预览还需编译器校验，不能用作直接发布或修复的授权。

B、C 的 `markdownDelta(cursor?)` 读取已确认的正文连续前缀。CFG 暂不交付可能属于结束标记的尾部，JSON 等待转义与 UTF-16 代理对完整。返回块序号 `block`、块内 UTF-16 起点 `offset` 和新增 `delta`，续读使用 `{ block, length: offset + delta.length }`。临时正文与程序版本独立。
