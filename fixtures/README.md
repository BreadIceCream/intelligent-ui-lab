# UI 树与程序样例

静态树 JSON 可交给 `@iui/protocol` 的 `validateTree`。程序样例使用运行时快照，或供编译的源文，用于检查状态联动、流式提交、版本切换和事件回放。

## 按用途选样

| 用途 | 样例与预期 |
| --- | --- |
| 单项组件与主题 | [组件预设](primitives.ts)覆盖全部 56 种注册组件。通过默认与自定义样本对照相同数据下的外观和交互 |
| 摄氏与华氏换算 | [温度换算](temperature.json)从 20°C 开始，一个滑块驱动两种单位的读数 |
| 一处输入更新多个读数 | [松饼食谱](recipe.json)从 3 份开始调整，范围为 1–12。调到 6 份时七种配料用量翻倍 |
| 图文、折叠与费用 | [出行预算](trip.json)从 2 人开始，人数范围为 1–8。每人 80 元车费、38 元午餐和 50 元门票，明细和总价随人数更新 |
| Markdown 排版 | [Markdown 样本](markdown.json)包含标题、段落、列表和普通围栏代码 |
| 筛选、排序与重置 | 在 `/#components` 的「组合示例」中选择「手冲实验筛选」。默认 6 组、平均 84.8 分。水温下限从 90°C 调到 92°C 后，表格和散点图缩减为 4 组，均分变为 85.0。列头排序只改变表格顺序，重置恢复筛选初值。[快照](brew-experiment.ts) · [浏览器用例](../tests/e2e/foundational-primitives.spec.ts) |
| 配置、图表与业务复制 | 在 `/#lab` 把任务数从 100 调到 110，预计运行成本从 `$16.80` 变为 `$18.48`。更改日期、勾选准备项并切换分析视图后，复制摘要应包含更新后的日期、任务数、费用和完成项数。重置恢复初值。[源文](evaluation.md) · [程序快照](evaluation.json) · [浏览器用例](../tests/e2e/visual-primitives.spec.ts) |
| 报名、票务与活动筹备 | 在 `/#coffee-festival` 点击「增加 5 位报名」，核对 73 人、预计收入 2,774 元和预算覆盖率 87%。切换到深度票后收入为 4,964 元，复制筹备清单可核对最新工作台状态。[源文](coffee-festival.cfg) · [程序快照](coffee-festival.json) · [浏览器用例](../tests/e2e/coffee-festival.spec.ts) |
| 版本衔接与错误 | [Runtime 快照](runtime.ts)用于验证标识、正确状态与失败后的可操作性。[源文样本](source.ts)用于验证指定流式停顿点 |

## 静态树常见约束

- 节点有树内唯一的非空 `id`、已注册的 `type` 和 `props`。容器必须显式提供 `children`，子节点按数组顺序呈现。可为空的容器用空数组，`Tabs` 等组件有各自的子项约束。校验最多接受 256 层，根节点计为第一层。[组件契约](../docs/component-reference.md) · [树校验](../packages/protocol/src/validate-tree.ts)
- 静态树的 `onChange` 和 `onClick` 是事件标识，须匹配 `[A-Za-z][A-Za-z0-9_-]*`。事件含 `type`、`nodeId` 和 `eventId`，禁用控件不派发事件。日期使用 `YYYY-MM-DD`，选项值在同一选择器内唯一，区间端点按从小到大排列。多选数组中的各项属于当前选项且互不重复。[事件类型](../packages/protocol/src/types.ts)
- 静态树中的 `Value` 须在 `value` 和 `source` 中二选一。`source` 引用同树中的 `Slider`、`Stepper` 或 `NumberInput`。显示值等于输入乘 `scale` 再加 `offset`，二者分别默认为 1 和 0。直接值及换算结果必须有限，引用控件时整个范围的换算结果都须有限。[读数与业务复制](../docs/component-inventory.md#读数与业务复制)
- 模型生成的动态列表使用稳定业务键。列表、局部状态和多值回调示例见[动态视图与结构化状态](../packages/runtime/README.md#动态视图与结构化状态)。

## 模型实验用例

模型实验的 18 道公开题由题库对照测试按题号从专项样本中选取。选题时，`complexity` 用于页面分组，`expected` 用于展示预期结果，`question` 填入可编辑的提问框。评估台的公开题 `LAB` 与 `/#lab` 的固定程序预览各有入口。[公开题](model-lab-cases.json) · [题库对照测试](model-lab-cases.test.ts) · [专项样本](../tests/live/README.md#真实专项和-abc-对照) · [泛化题库](../docs/model-evaluation.md#真实评测题库)

## 自定义属性

在 `/#components` 的单项预览中切换「默认」和「自定义」，在检查器核对 JSON。两种预设保留相同的内容、事件和数据。大多数样例调整根节点外观，`Show` 通过内部卡片对照状态色。省略外观字段采用组件默认样式，显式值 `false` 和 `0` 按字段契约校验。[预设](primitives.ts) · [属性参考](../docs/component-reference.md) · [视觉规范](../docs/component-inventory.md#默认视觉规范)

在检查器应用下列静态树。聚焦滑块并按一次方向键 `→`，滑块从 20 到 24，读数从 40 到 48 份。若将 `step` 改为 3，从 0 出发便无法按整步到达 100，校验会拒绝新树并保留最后一次有效预览。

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

显式指定滑块步长时，当前值和最大值都须可从最小值按整步到达，校验允许浮点误差。样例只接受组件声明的字段与资源。

## Runtime 固定快照

[Runtime 样本](runtime.json)使用 `schemaVersion: 2`。`states` 声明初值，`bindings` 将静态事件连接到状态，`sites` 和 `regions` 分别声明固定节点和动态区域的权限。`source` 在隔离引擎中读取 `state`，返回 `outputs` 声明的结果及 `$ui` 完整树。`authorProgram` 从[手写样本](runtime-authoring.ts)生成预编译文件，浏览器加载该文件。[Runtime 契约](../packages/runtime/README.md) · [快照形状测试](runtime.test.ts)

| 导出 | 操作与预期 |
| --- | --- |
| `temperatureReplay` | V1 展示说明，V2 首次显示 20°C。在 V2 调到 30°C 后，V3 保留该输入并声明计算，V4 首次显示 86°F。结束后调到 0°C 或 100°C，分别得到 32°F 或 212°F |
| `multiControlReplay` | 默认两份手冲套装共 96 元。改为三份，输入备注、开启配件并选冷萃后为 198 元。V2 插入说明并应用满三份折扣，金额变为 189 元，备注和选区可保留。重置只恢复份数 |
| `dualAnswerReplay` | 两条回答具有相同的状态、节点和事件标识，`answerId` 不同。只调整 A 时，B 保留 20°C |
| `failureReplay` | 从 V2 的 30°C 提交失败版本，保留 V2 的状态与旧事件。随后把原滑块调到 35°C，再提交修复后的 V3，结果为 95°F 并启用新事件 |

`runtimeFailureCases` 可单独提交。程序校验拒绝旧版格式与缺失的状态声明，回答归属由宿主核对，渲染结果校验拒绝外部资源。异常、非有限输出、运行限制及事件回滚由对应的运行时用例覆盖。`eventResult` 可先成功提交，温度调到 40°C 时撤回这次操作，后续合法输入仍可生效。

## 源文回放

[混排源文](source.ts)包含 Markdown、`js live` 和 JSX。温度样本的四段依次停在未完成声明、滑块就绪、公式已到达但结果未闭合以及完整输出。可以按源文划分的语义片段、字符、固定种子 42 的随机块或逐字节 UTF-8 解码输入。野餐采购用局部数组、纯函数和多状态回调验证 2、3、4 份对应 30、45、60 元。松饼源文比较面粉和牛奶，七种配料见[静态食谱](recipe.json)。纯文字样本里的普通 JSX 围栏只作展示。

## 维护与验证

从项目根目录运行测试来核对现有派生文件。修改对应的源文件、公开题清单或元数据后，加 `-u` 更新快照并审阅差异。

| 派生文件 | 来源 | 更新命令 |
| --- | --- | --- |
| [Runtime 回放快照](runtime.json) | [Runtime 手写样本](runtime-authoring.ts) | `pnpm test fixtures/runtime.test.ts -u -t '保持 Runtime'` |
| [手冲实验快照](brew-experiment.json) | [手冲实验手写样本](brew-experiment.ts) | `pnpm test fixtures/primitives.test.ts -u -t '保持手冲实验'` |
| [实验评估快照](evaluation.json) | [实验评估源码](evaluation.md) | `pnpm test fixtures/evaluation.test.ts -u` |
| [咖啡节快照](coffee-festival.json) | [咖啡节源码](coffee-festival.cfg) | `pnpm test fixtures/coffee-festival.test.ts -u` |
| [模型实验公开题](model-lab-cases.json) | [题号清单与专项样本](model-lab-cases.test.ts) | `pnpm test fixtures/model-lab-cases.test.ts -u` |
| [组件属性参考](../docs/component-reference.md) | [Shared 组件元数据](../packages/protocol/src/component-metadata.ts) | `pnpm test fixtures/component-reference.test.ts -u` |

用 `pnpm test fixtures/primitives.test.ts fixtures/runtime.test.ts fixtures/source.test.ts` 核对注册覆盖、预设往返、程序快照和源文分段。界面的读数、主题与交互见[组件浏览器用例](../tests/e2e/visual-primitives.spec.ts)。
