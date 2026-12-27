# UI 树样本

`evaluation.json` 是[实验评估源文](evaluation.md)的完整程序快照，供 [#lab](http://localhost:5173/#lab) 使用。其余静态 UI 样本各提供一棵树，直接传给 `@iui/protocol` 的 `validateTree`。节点包含树内唯一的非空 `id`、`type` 和 `props`。`Box`、`Row`、`Grid`、`Card`、`List`、`Disclosure`、`Show` 和 `Carousel` 必须提供 `children`，数组顺序就是展示顺序，也可以放空数组。校验最多接受 256 层，根节点计为第一层。

| 节点 | 属性 |
| --- | --- |
| `Box`、`Row`、`Grid`、`Card` | 可选 `padding`、`gap`，取 `none`、`sm`、`md` 或 `lg` |
| `List` | 布尔值 `ordered`，默认 `false` |
| `Disclosure` | 非空 `label`、布尔值 `defaultOpen`，默认 `false` |
| `Text` | 字符串 `content`，可选 `color` 取 `primary` 或 `secondary` |
| `Markdown`、`Heading` | 字符串 `content` |
| `Divider` | 无必填字段，默认可传 `{}` |
| `Slider`、`Stepper` | 非空 `label`、`value`、`onChange`。`min`、`max` 分别默认为 0、100。数值均须有限且满足 `min <= value <= max`、`min < max`，`Stepper` 的三个数值还须是安全整数 |
| `Button` | 非空 `label`、`onClick` |
| `Progress` | 非空 `label`、有限数值 `value`，范围 0–100 |
| `Input`、`Textarea` | 非空 `label`、字符串 `value`、`onChange`，可选字符串 `placeholder` |
| `Checkbox`、`Switch` | 非空 `label`、布尔值 `checked`、`onChange` |
| `Select`、`RadioGroup`、`SegmentedControl` | 非空 `label`、字符串 `value`、`onChange`。`options` 至少有一个选项，每个选项是唯一的非空字符串，`value` 必须与某个选项匹配 |
| `Value` | 有限数值 `value` 或同一树中 `Slider`、`Stepper` 节点的 ID `source`，二选一。可选 `scale`、`offset`、`precision` 和字符串 `unit` |
| `Image` | `asset` 取本地资源 `alpine` 或 `coast`，`alt` 为字符串。`aspectRatio` 支持 `16:9`（默认）、`4:3`、`1:1`，`fit` 支持 `cover`（默认）、`contain` |
| `Icon` | 非空 `label`，`name` 取[注册图标](../docs/component-reference.md#icon)，`tile` 可提供强调色底 |
| `Avatar` | 非空 `name` |
| `Badge` | 字符串 `content`，`tone` 取 `neutral`（默认）、`success`、`warning` 或 `info`，`dot` 可带状态点 |
| `CodeBlock` | 字符串 `code`、可选字符串 `language` |
| `Table` | 非空 `caption`、非空列标题数组 `columns`、二维字符串数组 `rows`。每一行与 `columns` 等长 |
| `BarChart`、`LineChart` | 非空 `label`、至少一项的标签数组 `labels`、等长的数值数组 `values`。每个数值有限且非负。可选字符串 `unit` |

`Value` 按 `输入 × scale + offset` 计算。有限数值 `scale`、`offset` 分别默认 1、0。`precision` 是 0–6 的整数，显式设置时固定显示该位数。省略时整数不补零，非整数四舍五入保留两位。引用数值控件时，其整个范围的换算结果必须有限。

下表中的控件均可指定 `disabled`，缺省为 `false`。`onChange` 和 `onClick` 是事件 ID，格式为 `[A-Za-z][A-Za-z0-9_-]*`。所有事件包含 `type`、`nodeId`、`eventId`。禁用控件不派发事件。

| 组件 | `type` | 载荷 |
| --- | --- | --- |
| `Slider`、`Stepper` | `change` | 数字 `value` |
| `Input`、`Textarea`、`DatePicker` | `input` | 字符串 `value` |
| `Checkbox`、`Switch` | `check` | 布尔值 `value` |
| `Select`、`RadioGroup`、`SegmentedControl` | `select` | 选项字符串 `value` |
| `Button` | `click` | 无 |

- `temperature.json` 的滑块从 20 开始，使用默认范围和 `event_1`，调整时同时更新摄氏及华氏读数。
- `recipe.json` 的份数滑块从 3 开始，范围 1–12。配料各自根据份数显示换算后的用量。
- `trip.json` 的出行人数从 2 开始，范围 1–8。费用明细和总额根据人数实时换算。
- `markdown.json` 以 `Markdown` 为根，包含标题、段落、列表和围栏代码。

## 模型实验用例

模型实验页的[公开题](model-lab-cases.json)由[题库对照测试](model-lab-cases.test.ts)从评测题库选取。调整公开题目后运行 `pnpm test fixtures/model-lab-cases.test.ts -u` 同步。预期结果仅供用户查看，未公开的评测题不打包到客户端。

## 自定义属性

对照[全部组件契约](../docs/component-reference.md)和[逐图说明](../docs/component-inventory.md#12-张界面参考的拆解)查看字段范围。日期使用 YYYY-MM-DD。Show 控制子树是否出现，Carousel 支持任意子节点。CopyButton 和 Link 的用户操作在客户端处理，不派发程序事件。Formula、DonutChart、Diagram、GeoMap 分别展示数学式、占比、分层连线和离线位置。

在单项预览中切换“默认”和“自定义”，通过检查器查看实际 JSON。[预设定义](primitives.ts)保留相同内容、事件与数据。大部分组件调整根节点属性，Show 只控制是否显示，自定义预设通过内部卡片展示状态色。旧树不需要迁移。以下字段均可省略。省略时组件保留上下文对应的原有样式，显式传 `false`、`0` 和不提供字段是不同输入。`null` 不表示清除属性，请直接删除该字段。

| 通用字段 | 允许值与含义 |
| --- | --- |
| `size` | `sm`、`md`、`lg` 分别为小、中、大。具体尺寸由控件和设备决定，默认与显式 `md` 不保证在所有设备上等高 |
| `padding`、`gap` | `none`、`sm`、`md`、`lg` 分别为 0、8、16、24px，按根字号缩放 |
| `radius` | `none`、`sm`、`md`、`lg` 分别为 0、8、12、16px |
| `align` | `start`、`center`、`end`，按组件作用于子项、交叉轴或文本 |
| 文本 `weight` | `normal`、`medium`、`semibold`，对应 400、500、600 |
| `density` | `regular`、`compact`，保留常规间距或压缩空白 |
| `tone` | 采用 `tone` 的图表和滑块支持 `neutral` 和 `accent`。Progress 另支持 `success`、`warning` 和 `violet`，Value 支持 `neutral`、`success` 和 `warning`。徽标使用上表单列的状态枚举 |

### 布局与容器

| 组件 | 支持的覆盖 | 省略时的表现 |
| --- | --- | --- |
| Box | `padding`、`gap`、`align`、`radius`、`surface`（default/subtle/success/warning）、`border`（布尔） | 透明、无边框和内边距，间距 16px |
| Card | 同 Box | 主题表面、细边框、16px 圆角、内边距与间距 |
| Row | `padding`、`gap`、`align`、`justify`（start/center/end/between）、`wrap`（布尔） | 按基线对齐，两端分布，间距 16px，不换行 |
| Grid | `padding`、`gap`、`columns`（整数 1–4） | 最多两列，行列间距均为 8px。列数为上限，空间不足会换行 |
| List | `density`、`marker`（default/none） | 按 `ordered` 显示编号或项目符号。隐藏标记仍保留列表语义 |
| Disclosure | `size`、`variant`（plain/card） | 上下分隔线，外层标题 20px，默认收起。嵌套时约束标题增量 |
| Divider | `variant`（solid/dashed）、`weight`（thin/thick） | 1px 实线，可切为 2px 或虚线 |

### 文本与媒体

| 组件 | 支持的覆盖 | 省略时的表现 |
| --- | --- | --- |
| Heading | `level`（数字 1、2、3）、`align` | 旧树保留 h2 语义及上下文样式。显式等级映射为 h1–h3，独立展示为 24、20、18px |
| Text | `color`、`size`、`weight`、`align` | 16px 正文，常规字重、主题主色 |
| Markdown | `density` | 段间距 16px，紧凑版减少间距，保留标题、列表和代码语义 |
| Image | `radius`、`width`（full/half/third），以及原有比例和裁剪 | 全宽，圆角 12px，不能传外部地址 |
| Icon | `size`、`color`（primary/secondary） | 20px 单色图标 |
| Avatar | `size`、`shape`（circle/square） | 40px 圆形，方形样式保留小圆角 |
| Badge | `size`、`variant`（soft/outline）、`tone`、`dot` | 中性浅底、胶囊形 |
| CodeBlock | `size`、`wrap`（布尔） | 等宽 14px，长行在代码区域内滚动 |

### 数据展示

| 组件 | 支持的覆盖 | 省略时的表现 |
| --- | --- | --- |
| Value | `size`、`weight`、`prefix`、`emphasis`、`tone` | 16px 半粗体，单位使用辅助文字。外观不参与计算 |
| Progress | `size`、`tone`、`showLabel` | 中性进度条，显示标签和进度 |
| Table | `density`、`striped`（布尔）、`align`、`columnAligns`、`emphasisColumn` | 常规间距，无斑马纹，表头和单元格起始对齐 |
| BarChart、LineChart | `tone`、`showGrid`（布尔），折线可指定 `seriesName` 和成对的 `compareName`、`compareValues` | 强调色，显示网格。隐藏网格仍保留基线、数值和单位 |

### 输入与操作

下列控件都接受 `size`。桌面命中高度随控件类型变化，窄屏优先使用 44px。指定尺寸时根据触控条件调整。原来的标签、禁用状态与事件 ID 继续生效。

| 组件 | 除尺寸外的可选字段 | 省略时的表现 |
| --- | --- | --- |
| Button | `variant`（primary/secondary/ghost）、`icon`（同 Icon.name）、`fullWidth`（布尔） | 主按钮，无装饰图标，按内容定宽 |
| Slider | `tone`、`prefix`、`unit`、`showBounds`、`step`（有限正数） | 中性滑轨。范围和值都是整数时步长为 1，否则沿用原生任意步长 |
| Stepper | 沿用范围与禁用设置 | 每次增减 1，到达边界禁用对应按钮 |
| Input | 沿用 `placeholder` | 单行输入 |
| Textarea | `monospace`、`rows`（整数 2–12）、`placeholder` | 显示 3 行，普通模式圆角 10px，超长内容内部滚动，等宽模式可手动拉高 |
| Checkbox、Switch | 沿用 `checked` 与 `disabled`，复选框可加 `description` 和 `strikeThrough` | 保留复选框或开关语义 |
| Select | 尺寸同时作用于触发器和弹层 | 保持悬停、勾选和键盘提交行为 |
| RadioGroup | `orientation`（horizontal/vertical） | 纵向排列，横排时允许换行 |
| SegmentedControl | `fullWidth`（布尔） | 按内容定宽 |

例如，在检查器中应用以下树。按一次右键可将 20 改为 24，读数从 40 变为 48 份。将 `step` 改为 3 后，由于从 0 出发无法按步长到达 100，校验会拒绝新树并保留最后一次有效预览。

```json
{
  "id": "demo", "type": "Box",
  "props": { "padding": "lg", "gap": "sm", "radius": "md", "surface": "subtle" },
  "children": [
    { "id": "count", "type": "Slider", "props": { "label": "数量", "value": 20, "step": 4, "size": "lg", "tone": "accent", "onChange": "change_count" } },
    { "id": "total", "type": "Value", "props": { "source": "count", "scale": 2, "unit": "份", "weight": "semibold" } }
  ]
}
```

显式步长要求当前值和最大值均可从最小值按整步到达，允许浮点舍入误差。预览仅接收所属组件声明的字段，不支持任意 `style`、`className`、函数或远程资源。

## Runtime 固定快照

[Runtime 样本](runtime.ts)提供格式号为 `1` 的完整程序快照。`root` 是静态树模板，`states` 声明初值。`bindings` 将控件事件绑定到状态，`targets` 将一个状态或具名输出映射到一个节点属性。`source` 是供隔离引擎处理的同步函数体文本，合法样本只读取 `state`，返回与 `outputs` 对应的标量对象。`validateProgram` 检查静态结构与引用，样本测试不会执行 `source`。

| 导出 | 回放步骤和预期结果 |
| --- | --- |
| `temperatureReplay` | V1 只有说明。V2 初次显示 20°C，此时用 `n2` 的 `event_1` 将 `s1` 调到 30。V3 将初值改为 5 并声明 `fahrenheit`，保留已有的 30°C，结果容器仍为空。V4 首次显示 86°F，原滑块继续可用。结束后调整到 0°C、100°C，预期分别显示 32°F、212°F。 |
| `multiControlReplay` | V1 包含数字、文字、布尔、选项和点击五类操作。默认两份手冲套装共 96 元。将份数设为 3，输入中文备注、开启配件并选择冷萃套装，金额变为 198 元。V2 在备注框之前插入说明，三份起每份减 3 元，金额变为 189 元且备注与选区可保留。“重置份数”仅将份数改回 2，其他输入继续生效。 |
| `dualAnswerReplay` | A 与 B 的 `answerId` 分别为 `temperature-a`、`temperature-b`，其余声明相同。分别推进到 V2，只在 A 调到 30°C，B 应保留 20°C。 |
| `failureReplay` | 从 `initial` 的 V2 调到 30°C，再提交 `failure` 的 V3。计算返回非有限数，仍应使用 V2 的状态与 `event_1`。把原滑块调到 35°C 后提交 `recovered`，首次结果应为 95°F。修复版继续使用序号 3，提交成功后才启用 `event_refined` 和新增开关。 |

`runtimeFailureCases` 提供可单独提交的快照。静态错误 `wrongSchema`、`missingState`、`externalAsset` 分别定位到 `$.schemaVersion`、`$.targets[0].state`、`$.root.children[1].props.asset`。`foreignAnswer` 的结构有效，需由宿主核对所属回答。`throws`、`promise`、`nonFinite`、`missingOutput`、`extraOutput`、`invalidTree`、`hostAccess` 和 `executionLimit` 留给隔离引擎及提交阶段验收。`eventResult` 可先成功提交，只在温度调到 40°C 时产生非有限输出。该次事件应回滚，随后合法输入可继续写入。

## 源文回放

[source.ts](source.ts) 保存 Markdown、`js live` 和 JSX 混合源文。野餐采购样本使用局部数组、纯函数、表达式和多状态 setter 回调，核对 2、3、4 份对应的总价 30、45、60 元。温度样本的四段分别停在未完成声明、可操作滑块、已到达公式和完整结果。字符、固定种子 42 的随机块和逐字节 UTF-8 解码均保留相同暂停点。配料示例只比较面粉和牛奶，完整七种配料回归沿用组件库样本。纯文字含普通 JSX 围栏，示例标签不可交互。
