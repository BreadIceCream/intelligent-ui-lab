# 模型输出指令

[buildInstructions](prompt.ts) 把显式选择的协议、v15 组件目录、权限约束和通用示例组成 Responses 的 `instructions`。用户问题单独写入 `input`。不发送验收预期、题号或本地回放。

## 目录与选项

[目录生成](catalog.ts)按 Shared 的 [componentTypes](../../../../packages/protocol/src/types.ts) 顺序读取[字段契约](../../../../packages/protocol/src/component-metadata.ts)。`?` 表示可省略，`*` 表示可动态绑定。每一行完整列出该组件允许的属性和标记。词典只解释同名字段的类型和限制，没有跨组件授权。图标枚举和日期格式分别定义一次。每个 `onChange` 旁都标明 `value setter` 或 `checked setter`，词典解释它们对应的受控属性。容易混淆的 `title`、`tone`、`variant`、`weight`、`value`、`onChange` 在各组件行内展开。使用 `buildInstructions(protocol, 'expanded')` 可生成同版的逐字段对照。

长界面按独立区域输出。A 组的独立顶层元素可分别出现，B、C 组在每个 `jsx` 块闭合且依赖齐备后才有机会提交控件。尽早给出可以实际操作的输入和结果。需要同时布局的内容保留在同一容器中。

`Icon` 设置 `tile` 并省略 `color` 时，底板使用主题强调色，浅色主题为蓝底白图。指定 `color` 后图标改用对应前景色，底板改用较淡的背景。`primary` 指正文色。

数值输入控件声明标签、上下界和事件。只读 `Value` 展示计算结果，名称用独立的 `Text`。例如选择与区间示例先选择组别、调节范围，再把组数与跨度的乘积放到名称旁。这样可以单独设置名称与读数的样式，输出也不受控件上下界影响。

选择项可以是字符串，也可以为每项同时指定 `label` 和 `value`。显示名称和单位放在 `label`，实际选择值始终为字符串。多选受控值是唯一字符串数组，区间是两个有序数。Tabs 的每个选项直接对应一个面板。图标和图片只可引用预置名称。计算、事件和数据验证见[架构](../../../../docs/architecture.md#4-从源文本到用户操作)。

## 协议与检查

压缩指令时先核对字段归属，再比较长度。三个协议都要逐行还原并对照字段名、必填性、绑定、枚举、约束、默认值、事件和容器标记。保留所有示例和执行边界，检查真实 SDK 请求形状与 QuickJS 交互。核对通过后才用 `node tests/live/measure-instructions.mjs --tokens` 估算 Token。真实用量按 API 回执另计。

A 组识别 Markdown、独立的 `js live` 执行块和 JSX。B 组用严格 JSON 包装块，C 组使用 Custom Tools 和 CFG。三组共用标准 JavaScript、JSX 及相同的四组实际示例。Markdown 与普通代码块只用于展示。[解析规则](../../../../packages/parser/README.md) · [编译边界](../../../../packages/compiler/README.md)

更改组件、模型可见约束或示例时递增指令版本，更新预览和属性参考。运行 `pnpm test apps/server/src/model/prompt.test.ts fixtures/prompt-execution.test.ts` 验证目录与协议，再用 QuickJS 核对输入、数组派生、带键列表和范围选择。正式[题库](../../../../docs/model-evaluation.md#真实评测题库)不得用于提示示例。[v11 的实测结果](../../../../docs/generalization-baseline.md)只适用于该版本。
