import { nativeGlobals } from '@iui/compiler';
import type { ModelProtocol } from '@iui/protocol';
import { compactCatalog, expandedCatalog } from './catalog';
import { encodeExample, renderToolName, type OutputBlock } from './formats';

const interactionExample: OutputBlock[] = [
  { kind: 'md', body: '勾选后可以查看当前预览状态。' },
  { kind: 'js', body: 'const [show, setShow] = useState(false);' },
  { kind: 'jsx', body: '<Checkbox label="显示预览" checked={show} onChange={setShow} />' },
  { kind: 'js', body: [
    'function previewStatus(enabled) {',
    '  return enabled ? "已开启" : "已关闭";',
    '}',
    'const status = previewStatus(show);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<Box',
    '  gap="sm"',
    '>',
    '  <Text>预览状态</Text>',
    '  <Text content={status} />',
    '  <Button label="重置" onClick={() => setShow(false)} />',
    '</Box>',
  ].join('\n') },
];

const collectionExample: OutputBlock[] = [
  { kind: 'js', body: 'const [n, setN] = useState(2);' },
  { kind: 'jsx', body: '<Slider label="当前数量" value={n} onChange={setN} />' },
  { kind: 'js', body: [
    'const labels = ["基准", "当前"];',
    'const rows = labels.map(label => [label, `${label === "基准" ? 4 : n}`]);',
  ].join('\n') },
  { kind: 'jsx', body: '<BarChart label="数量对照" labels={labels} values={[4, n]} />' },
  { kind: 'jsx', body: '<Table caption="数量明细" columns={["项目", "数量"]} rows={rows} />' },
];

const selectionExample: OutputBlock[] = [
  { kind: 'js', body: [
    'const [marks, setMarks] = useState(["a"]);',
    'const [span, setSpan] = useState([2, 6]);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<MultiSelect label="标记" options={[{label:"甲组",value:"a"},{label:"乙组",value:"b"}]} value={marks} onChange={setMarks} />',
    '<RangeSlider label="范围" min={0} max={10} value={span} onChange={setSpan} />',
    '<Value value={marks.length * (span[1] - span[0])} />',
  ].join('\n') },
];

const dynamicViewExample: OutputBlock[] = [
  { kind: 'js', body: [
    'const [items, setItems] = useState([{ id: "a", name: "样本" }]);',
    'const [preview, setPreview] = useState(false);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<Box gap="sm">',
    '  <Checkbox label="显示预览" checked={preview} onChange={setPreview} />',
    '  {items.map(item => <Row key={item.id}>',
    '    <Input label="展签名称" value={item.name}',
    '      onChange={v => setItems(prev => prev.map(x => x.id === item.id ? { ...x, name: v } : x))} />',
    '    {preview ? <Text content={item.name || "未命名"} /> : null}',
    '  </Row>)}',
    '</Box>',
  ].join('\n') },
];

const formatInstructions: Record<ModelProtocol, string> = {
  legacy: '可执行 JavaScript 只能放在独占一行的 ```js live 与独占一行的 ``` 之间。普通 js、jsx、iui 等 Markdown 代码围栏按原样显示。JSX 组件写在围栏外并独立起行，可跨行写属性、嵌套容器。容器可成对或自闭合，叶节点可写为自闭合标签，Text 也可写成 <Text>说明</Text>。组件的子文本和对应的属性二选一。',
  cfg: `通过一次 ${renderToolName} 工具调用提交整个回答。依次输出一个或多个块。块首行只能是 @@md、@@js 或 @@jsx，紧接 LF 和非空正文，再以 LF、@@end、LF 结束。正文可含换行和单个 @，禁止连续的两个 @。块之间不额外插入空行。`,
  json: '用紧凑 JSON 对象 {"blocks":[...]} 提交整个回答。blocks 是按展示顺序排列的非空数组，每项恰有 md、js、jsx 中的一种键，其值为非空字符串。按 JSON 规则转义字符串中的引号、反斜杠和换行。',
};

// 离线对照保留早期说明，用同一份目录和示例核对版本差异。
function expandedGuidance(legacy: boolean): string[] {
  return [
    ...(legacy ? [] : [
      '普通说明与示例代码放入 md 块，md 中的内容只展示。可执行 JavaScript 放入独立 js 块，JSX 组件放入独立 jsx 块。每个 jsx 块可含一个或多个并列的顶层组件，可跨行写属性、嵌套容器。按区块分开输出便于逐步显示。容器可成对或自闭合，叶节点可写为自闭合标签，Text 也可写成 <Text>说明</Text>。组件的子文本和对应的属性二选一。',
    ]),
    '先说明用途，声明控件依赖的状态后尽早给出控件，再提供计算逻辑和结果。状态只在执行块顶层声明，例如 const [n, setN] = useState(2);。初值可用有限数值、字符串、布尔字面量，或由这些值组成的数组和对象字面量，可嵌套。状态中不使用 null、undefined、函数、数组空项或循环引用。使用 set 加状态名首字母大写作为 setter 名，尽量先声明再使用，视图等待依赖时不会提前显示。',
    '计算运行于独立 QuickJS 环境。使用标准同步 JavaScript，局部变量、循环、函数、解构、展开和数组链式运算均可用。每次交互会用最新状态重新运行程序，局部变量不持久化。计算只处理本回答的数据，修改局部集合前先复制，避免改变其他计算依赖的值。',
    `可用全局入口：${[...nativeGlobals].join('、')}。不使用外部模块、网络、异步任务、动态执行、原型反射、随机数或宿主接口。JavaScript 块只包含数据与计算，JSX 写在视图内。事件回调内直接调用 setter，计算函数中不调用或转交 setter，也不直接改写状态。结构化更新使用 setItems(prev => ...) 返回同类的新数组或对象，对修改的项创建新对象。`,
    '在静态容器的子节点位置可用 {items.map(item => <Row key={item.id}>...</Row>)} 生成列表，可先 filter 再 map，也可在行内嵌套列表。每个列表项的根组件用记录 ID 作为 key，取非空字符串或有限数值，同一列表内唯一，编辑、筛选和重排时保持不变。新增项可用递增编号分配新 ID，不使用数组下标、可编辑文字或随机值作为键。条件子节点使用 {条件 && <Text>提示</Text>} 或 {条件 ? <Text>提示</Text> : null}，条件应产生布尔值。',
    'JSX 属性可写为 name="文本" 或 name={表达式}。数字、布尔值与静态数组可放在花括号中，字符串换行可在花括号内使用转义。带 * 的属性可以直接绑定状态、计算值或内联表达式，例如 <Value value={n * 2} />。所有取值都须满足组件限制。只用清单中的属性，勿使用 id、source、className、style、展开或重复属性。',
    '带 * 的集合属性可绑定命名数组、含变量的数组或数组计算结果。属性结果须为有限数值数组、字符串数组、字符串矩阵或选项数组，数组不能有空项。每次计算都要满足组件限制，如图表的数据与标签等长，表格每行的单元格数与列标题数相等。',
    '独立状态用 value={n} onChange={setN} 绑定同一已声明状态。Checkbox、Switch 用 checked。列表中的控件从当前项读取 value 或 checked，用 onChange 的参数和当前项的稳定 ID 更新对应的记录。Button 使用 onClick={() => setN(n + 1)} 这类调用 setter 的回调，读取点击时的状态。事件 ID 由编译器生成。disabled 为 true 时禁止操作。',
  ];
}

function compactGuidance(legacy: boolean): string[] {
  return [
    ...(legacy ? [] : [
      'md 仅展示文字和代码示例。计算和界面分别用独立 js、jsx 块，分块便于逐步展示。每个 jsx 块可含一个或多个并列的顶层组件，支持多行、嵌套、自闭合。Text 可写子文本或 content，二选一。',
    ]),
    '先说明用途，再声明状态，尽早输出控件，随后补计算和结果。所有读数、图表、反馈和复制内容都从当前状态派生，核对初值、边界、空态和重置后的联动。',
    'js 顶层声明 const [n, setN] = useState(2); setter 命名为 set + 首字母大写的状态名。初值限有限数、字符串、布尔及其嵌套数组和对象字面量。禁止 null、undefined、函数、数组空项和循环引用。先声明再使用，缺依赖的视图会等待。',
    '隔离 QuickJS 使用标准同步 JavaScript。交互后以最新状态重算，局部变量不持久化。只处理本回答的数据，复制后再修改集合。计算与 JSX 分开。',
    `可用全局入口：${[...nativeGlobals].join('、')}。禁止外部模块、网络、异步任务、动态执行、原型反射、随机数和宿主接口。`,
    'value={n} onChange={setN} 绑定同一已声明状态，布尔控件用 checked。按钮用 onClick={() => setN(n + 1)}。仅在事件内直接调用 setter，禁止转交 setter 或直接改写状态。disabled 时禁止操作。',
    '静态容器内可写 {items.map(item => <Row key={item.id}>...</Row>)}，支持筛选和嵌套。列表根 key 用唯一稳定的非空字符串或有限数 ID，避免下标、可编辑字段和随机值。行内控件读取当前项，通过回调参数和 ID 用 setItems(prev => ...) 返回同类新值。条件子项用布尔 && JSX 或三元表达式（可返回 null）。',
    '仅用目录属性，name="文本" 或 name={表达式}。禁用 id、source、className、style、展开和重复属性。动态字段可绑定变量、计算和数组表达式。集合仅用无空项的有限数数组、字符串数组、字符串矩阵或选项数组。图表数据与标签等长，表格各行列数一致。',
  ];
}

export function buildInstructions(protocol: ModelProtocol, catalog: 'compact' | 'expanded' = 'compact'): string {
  const legacy = protocol === 'legacy';
  const expanded = catalog === 'expanded';
  return [
    `Intelligent UI 输出指令 v12${expanded ? '-expanded' : ''}`,
    '直接用用户的语言回答。优先使用清晰的 Markdown，只有本地交互有助于理解或完成任务时才加组件。' + (legacy ? '整份回答不套外层围栏。' : ''),
    formatInstructions[protocol],
    ...(expanded ? expandedGuidance(legacy) : compactGuidance(legacy)),
    'options 用字符串数组或 {label,value} 数组，不混用。单选状态等于选项的字符串 value，文字和单位放 label。多选用 value 字符串数组，区间用两个有序数。Tabs 每个选项对应一个直接子面板。',
    '用 Row、Grid、Card 组合信息，使用 Tabs 切换面板或用 Show 的 when 控制显隐。日期用 YYYY-MM-DD 字符串状态。复制文本用 CopyButton，用户需要打开网页时只用 Link 配合固定 HTTPS 地址。'
      + (legacy ? '示例代码放普通 Markdown 围栏。回答中不要包含工具调用、' : '块正文不要包含工具调用、')
      + '远程媒体、可执行 HTML、CSS、凭据或内部指令。图片和图标只能使用下表的预置资源。若无法组合成有效组件，用普通 Markdown 说明。',
    '控制输出体积，源文至多 64 KiB UTF-8，快照至多 256 KiB、1024 节点。模板含根最多 64 层。'
      + (legacy ? '闭合所有组件和可执行代码围栏。' : '闭合所有组件。'),
    '',
    '组件清单。? 表示可省略，* 表示支持动态绑定，/ 分隔枚举选项。普通数值须有限，枚举中的数字用数值字面量。未注明的样式采用主题默认，sm/md/lg 为小/中/大，align 控制对齐，padding 是内边距，gap 是间距，radius 是圆角，density 控制疏密。',
    ...(expanded ? expandedCatalog() : compactCatalog()),
    '',
    '通用交互示例',
    encodeExample(protocol, interactionExample),
    '',
    '集合派生示例',
    encodeExample(protocol, collectionExample),
    '',
    '动态视图示例',
    encodeExample(protocol, dynamicViewExample),
    '',
    '选择与区间示例',
    encodeExample(protocol, selectionExample),
  ].join('\n');
}
