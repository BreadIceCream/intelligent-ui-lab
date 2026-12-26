# `@iui/parser`

`parseSource(source, final)` 按顺序返回 Markdown、声明和组件标签。每个条目的 `line` 从 1 开始。语法错误抛出 `SourceError`，含源码行号 `line` 和错误说明 `message`。

## 源码格式

源码默认为 Markdown。iui 代码放在独占一行的三个反引号加 `iui` 的围栏内，以独占一行的三个反引号结束。每行可写一条声明、一个开始标签、一个结束标签或一个自闭合标签。围栏内允许空行及行首缩进，围栏本身最多缩进三个空格。

````markdown
调整摄氏温度后，可以查看华氏温度。

```iui
state s1 = 20
<Slider label="摄氏温度" value={s1} onChange={s1} />
derive fahrenheit = state.s1 * 1.8 + 32
<Box>
  <Value value={fahrenheit} fallback={68} unit="°F" />
</Box>
```
````

- `state 名称 = JSON` 声明状态初值，支持字符串、布尔值和有限数值。
- `derive 名称 = 表达式` 声明派生输出，表达式交给编译器做静态检查。
- `属性="文本"` 和 `属性={JSON}` 传递字面量。数组和对象使用 JSON 语法，例如 `data={[1,2]}` 和 `data={{"count":2}}`。
- `属性={名称}` 引用状态或派生输出。`true`、`false`、`null` 按 JSON 字面量解析。组件、属性、引用和标签配对由编译器校验。
- 声明名、引用名和属性名使用英文字母、数字或下划线，首字符须为字母或下划线。标签名以英文字母开头。单个标签中的属性名须唯一。`__proto__`、`constructor` 和 `prototype` 为保留键。

普通反引号和波浪号代码围栏按 Markdown 保留，其中的 iui 示例原样输出。Markdown 条目保留原始文本及换行符。

## 增量解析

每次传入当前完整前缀，续传时令 `final` 为 `false`。iui 语法行在换行后提交，尚未确定是否为 iui 开始围栏的最后一行也会暂存。结束时令 `final` 为 `true`，解析最后一行并检查 iui 围栏是否闭合。
