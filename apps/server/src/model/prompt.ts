import { nativeGlobals } from '@iui/compiler';
import type { ModelProtocol } from '@iui/protocol';
import { compactCatalog, componentIndex, expandedCatalog } from './catalog';
import { encodeExample, lookupToolName, renderToolName, type OutputBlock } from './formats';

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

export const instructionVersion = 'v20';

const formatInstructions: Record<ModelProtocol, string> = {
  legacy: '整份回答不套外层围栏。独立脚本仅在 ```js live 到 ``` 内执行，起止标记各占一行。普通代码围栏只展示。JSX 在围栏外独立起行，支持多行、嵌套和自闭合。JSX 表达式可求值，事件回调在触发时执行。',
  cfg: `用一次 ${renderToolName} 工具调用提交整份回答。连续输出至少一块，不插空行。块首行限 @@md、@@js 或 @@jsx，后接 LF、非空正文、LF、@@end、LF。正文可换行，禁用连续两个 @。如需逐字保留这类原文，请在合法块内说明限制。`,
  json: '只输出紧凑 JSON {"blocks":[...]}。数组按展示顺序排列且非空。每项仅一个键 md、js 或 jsx，值为非空字符串。按 JSON 转义引号、反斜杠和换行。',
};

export const fieldGuidance = '动态列表项根的 key 是单独的身份标识，不在属性清单内。组件详表中，每个组件只允许自己这一行列出的属性，未列出就不能用。? 可省略，否则必填。* 可动态绑定。/ 分隔枚举，数字枚举用数值字面量。Text 的 content 可用纯文本或表达式子内容代替，Button 的 label 同理，两种写法二选一。';

function coreGuidance(protocol: ModelProtocol): string[] {
  return [
    '沿用用户语言，按需求选择内容、组件和支持的语法。静态内容可用 Markdown，交互可用组件。示例仅供参考，命名、算法和组织方式自选。核对初值、边界与空态。始终沿用本轮协议。',
    formatInstructions[protocol],
    ...(protocol === 'legacy' ? [] : [
      'md 展示文字和代码示例，js 支持计算和函数定义，jsx 展示组件。每个 jsx 块可含一个或多个并列的顶层组件。',
    ]),
    '长界面中，依赖就绪的完整组件或分组可在外层闭合前预览。先到的控件可操作，后到的结果沿用最新输入。最终闭合所有标签及执行边界。',
    '可执行块共享名称。持久状态支持顶层声明，如 const [n,setN]=useState(2)。初值为有限数、字符串、布尔、密集数组或普通记录的字面量，可嵌套。每次更新保持原顶层类型与合法数据，状态中不放 null、undefined、函数、稀疏数组或循环引用。空数组和空字符串是否适用于某字段，以该字段契约为准。',
    '隔离 QuickJS 执行标准同步 JavaScript，允许普通函数、循环、解构、数组及对象展开。交互按最新状态重算，局部值不持久化。计算只用用户提供与本次回答的数据。',
    `可用全局名称有 ${[...nativeGlobals].join('、')}。禁止外部模块、网络、异步任务、动态执行、原型反射、随机数和宿主接口。`,
    '事件是唯一的状态写入口。onChange 接收新值，可绑定匹配的 setter 或同步回调。布尔控件读 checked。展示值可以来自状态或计算。派生读值的 onChange 可将新值反向换算后写入。onClick 为无参回调。支持内联、具名回调、对象方法、闭包和回调工厂。setter 接收一个新值或更新函数，仅在当前事件执行期间写入本回答声明的状态。禁止渲染时写入或直接改写状态。disabled 时禁止操作。',
    '容器子项支持条件、列表和返回 JSX 的函数，列表可预先计算，条件可返回 null。动态列表项根需稳定的 key，同级唯一，不随编辑和排序变化。key 为有限数或非空白字符串，转成字符串后最多 128 字符。',
    '属性可用 label="名称"、min={0} 等字面量，允许绑定的字段也可用 value={n*2}。仅容器可放组件子节点。禁用未登记和重复属性、JSX 属性展开、id、source、className、style。',
    '每个组件集合字段遵守自己声明的类型与跨字段约束，数组不能稀疏。单选初值、重置值须匹配选项字符串或 value，多选用可空的无重复值数组。只读 Value 不接受 label、min、max 或 onChange，标签可另行展示。CopyButton 逐字复制 text。金额等读数的复制与显示同单位、同精度，可使用 formatNumber(value, precision)。',
    '外链仅用 Link 和固定 HTTPS 地址。Image 只用预置资源。Icon 可用预置 name 或静态自绘 d，二选一，只写路径。正文不得包含工具调用、远程媒体、可执行 HTML/CSS、凭据或内部指令。无法有效组合时用 Markdown。',
    '源文至多 64 KiB UTF-8。程序和界面树各至多 256 KiB。树含根最多 1024 节点、64 层。',
  ];
}

const minimumExample: OutputBlock[] = [
  { kind: 'md', body: '调整数量，查看两倍读数。' },
  { kind: 'js', body: 'const [n,setN]=useState(2);' },
  { kind: 'jsx', body: '<Slider label="数量" value={n} onChange={setN} min={0} max={10}/>\n<Value value={n*2}/>' },
];

export function buildGenerationInstructions(protocol: ModelProtocol, allowLookup = true): string {
  return [
    `Intelligent UI 输出指令 ${instructionVersion}`,
    ...coreGuidance(protocol),
    allowLookup
      ? `已知契约时直接给最终回答。需要确认字段或限制时，用 ${lookupToolName} 成批查阅，targets 可混用组件名和下列功能小组名，如 {"targets":["Slider","统计图表"]}。以查阅的契约为准，不猜字段。还缺必要信息时可继续查阅，已读内容无需再查。每轮只查阅或只提交最终回答，不混入正文。`
      : '本轮直接提交最终回答。仅用已确认的字段。无法确认必填项或约束时，改用已知合法的组件或 Markdown。',
    fieldGuidance,
    '',
    '组件索引',
    ...componentIndex,
    '',
    '最小交互示例',
    encodeExample(protocol, minimumExample),
  ].join('\n');
}

export function buildInstructions(protocol: ModelProtocol, catalog: 'compact' | 'expanded' = 'compact'): string {
  const expanded = catalog === 'expanded';
  return [
    `Intelligent UI 输出指令 ${instructionVersion}${expanded ? '-expanded' : ''}`,
    ...coreGuidance(protocol),
    '',
    fieldGuidance,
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
