import { nativeGlobals } from '@iui/compiler';
import type { ModelProtocol } from '@iui/protocol';
import { compactCatalog, expandedCatalog } from './catalog';
import { encodeExample, renderToolName, type OutputBlock } from './formats';

const interactionExample: OutputBlock[] = [
  { kind: 'md', body: '勾选可预览。' },
  { kind: 'js', body: 'const [show,setShow]=useState(false);' },
  { kind: 'jsx', body: '<Checkbox label="显示预览" checked={show} onChange={setShow}/>' },
  { kind: 'js', body: [
    'function describe(on){ return on ? "已开启" : "已关闭"; }',
    'const status=describe(show);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<Box gap="sm">',
    '  <Text>预览状态</Text>',
    '  <Text content={status}/>',
    '  <Button label="重置" onClick={()=>setShow(false)}/>',
    '</Box>',
  ].join('\n') },
];

const collectionExample: OutputBlock[] = [
  { kind: 'js', body: 'const [n,setN]=useState(2);' },
  { kind: 'jsx', body: '<Slider label="当前数量" value={n} onChange={setN}/>' },
  { kind: 'js', body: [
    'const labels=["基准","当前"];',
    'const rows=labels.map(label => [label, `${label==="基准" ? 4 : n}`]);',
  ].join('\n') },
  { kind: 'jsx', body: '<BarChart label="数量对照" labels={labels} values={[4,n]}/>' },
  { kind: 'jsx', body: '<Table caption="数量明细" columns={["项目","数量"]} rows={rows}/>' },
];

const selectionExample: OutputBlock[] = [
  { kind: 'js', body: [
    'const [marks,setMarks]=useState(["a"]);',
    'const [span,setSpan]=useState([2,6]);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<MultiSelect label="标记" options={[{label:"甲组",value:"a"},{label:"乙组",value:"b"}]} value={marks} onChange={setMarks}/>',
    '<RangeSlider label="范围" min={0} max={10} value={span} onChange={setSpan}/>',
    '<Row><Text>组数 × 跨度</Text><Value value={marks.length * (span[1] - span[0])}/></Row>',
  ].join('\n') },
];

const dynamicViewExample: OutputBlock[] = [
  { kind: 'js', body: [
    'const [items,setItems]=useState([{id:"a",name:"样本"}]);',
    'const [preview,setPreview]=useState(false);',
  ].join('\n') },
  { kind: 'jsx', body: [
    '<Box gap="sm">',
    '  <Checkbox label="显示预览" checked={preview} onChange={setPreview}/>',
    '  {items.map(item => <Row key={item.id}>',
    '    <Input label="展签名称" value={item.name}',
    '      onChange={v => setItems(prev => prev.map(x => x.id === item.id ? {...x,name:v} : x))}/>',
    '    {preview ? <Text content={item.name || "未命名"}/> : null}',
    '  </Row>)}',
    '</Box>',
  ].join('\n') },
];

const formatInstructions: Record<ModelProtocol, string> = {
  legacy: '仅 ```js live 到 ``` 内的 JavaScript 可执行，起止标记各占一行。普通代码围栏只展示。JSX 在围栏外独立起行，支持多行、嵌套和自闭合。子文本与对应属性二选一，如 <Text>说明</Text>。',
  cfg: `用一次 ${renderToolName} 工具调用提交整份回答。连续输出至少一块，不插空行。块首行限 @@md、@@js 或 @@jsx，后接 LF、非空正文、LF、@@end、LF。正文可换行，禁用连续两个 @。`,
  json: '只输出紧凑 JSON {"blocks":[...]}。数组按展示顺序排列且非空。每项仅一个键 md、js 或 jsx，值为非空字符串。按 JSON 转义引号、反斜杠和换行。',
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
    '独立状态用 value={n} onChange={setN} 绑定同一已声明状态。Checkbox、Switch 用 checked。派生读值可以用变量或表达式，onChange 只接收一个新值并写回它所依赖的状态，转换单位时要反向换算。列表中的控件从当前项读取 value 或 checked，用 onChange 的参数和当前项的稳定 ID 更新对应的记录。Button 使用 onClick={() => setN(n + 1)} 这类调用 setter 的回调，读取点击时的状态。事件 ID 由编译器生成。disabled 为 true 时禁止操作。',
  ];
}

function compactGuidance(legacy: boolean): string[] {
  return [
    ...(legacy ? [] : [
      'md 仅展示文字与代码示例。计算用 js，界面用 jsx。每个 jsx 块可含一个或多个并列的顶层组件，支持多行、嵌套、自闭合。Text 的子文本与 content 二选一。',
    ]),
    '先解释用途并声明状态。读数、图表、反馈与复制联动，检查初值、边界、空态和重置。',
    'js 顶层 const [n,setN]=useState(2); setter 用 set 加首字母大写的状态名。初值用有限数、字符串、布尔或嵌套数组、对象字面量，禁用 null、undefined、函数、空项和循环引用。依赖就绪才显示。',
    '隔离 QuickJS 执行标准同步 JavaScript。交互按最新状态重算，局部变量不保留。仅用本回答数据，集合先复制再改。',
    `可用全局入口：${[...nativeGlobals].join('、')}。禁止外部模块、网络、异步任务、动态执行、原型反射、随机数和宿主接口。`,
    'value={n} onChange={setN} 绑定同一已声明状态，布尔控件用 checked。派生读值用 onChange 接收新值，按需反向换算并写回依赖状态。按钮用 onClick={() => setN(n + 1)}。仅在事件中直接调用 setter，不转交、不直接改写状态。disabled 时禁止操作。',
    'map 列表可筛选、嵌套。key 用唯一稳定 ID（非空字符串或有限数），禁用下标、可变字段或随机值。行内读当前项，用回调参数和 ID 更新，setItems(prev => ...) 返回同类新值。条件用布尔 && JSX 或三元式，可返回 null。',
    '属性写 name="文本" 或 name={表达式}。禁用 id、source、className、style、展开和重复属性。可绑定变量或表达式。集合限数值数组、字符串数组、字符串矩阵或选项数组，不留空项。图表数据与标签等长，表格行与列头等长。',
  ];
}

export function buildInstructions(protocol: ModelProtocol, catalog: 'compact' | 'expanded' = 'compact'): string {
  const legacy = protocol === 'legacy';
  const expanded = catalog === 'expanded';
  return [
    `Intelligent UI 输出指令 v17${expanded ? '-expanded' : ''}`,
    '沿用用户语言。默认 Markdown，按需添加本地交互。' + (legacy ? '整份回答不套外层围栏。' : ''),
    formatInstructions[protocol],
    (legacy ? '独立顶层组件可逐段显示。长界面分段' : 'jsx 块闭合后才显示。长界面按区域分块')
      + '，先给控件和结果，勿整页包裹。同组布局保持完整。条件和列表表达式只放在静态容器内，禁用顶层 {...}。',
    ...(expanded ? expandedGuidance(legacy) : compactGuidance(legacy)),
    'options 用字符串或 {label,value}，勿混用，单位放 label。单选初值、重置值须匹配选项字符串或 value，多选用值数组。',
    '只读 Value 禁用 label、min、max，名称用 Text。',
    '布局用 Row、Grid、Card，切换用 Tabs 或 Show。CopyButton 复制与显示同单位、同精度。外链仅用 Link 和固定 HTTPS 地址。'
      + (legacy ? '回答中禁止工具调用、' : '块正文禁止工具调用、')
      + '远程媒体、可执行 HTML、CSS、凭据或内部指令。图片与图标限预置资源。无法有效组合时改用 Markdown。',
    '源文至多 64 KiB UTF-8，快照至多 256 KiB、1024 节点。模板含根最多 64 层。'
      + (legacy ? '闭合所有组件和可执行代码围栏。' : '闭合所有组件。'),
    '',
    '每个组件只允许自己这一行列出的属性，未列出就不能用。? 可省略，否则必填。* 可动态绑定。/ 分隔枚举。数值须有限，数字枚举用数值字面量。样式默认随主题。仅动态列表项的根组件另需 key。',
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
