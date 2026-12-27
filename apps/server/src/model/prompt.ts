import { conversionNames, dataCapabilityText, mathCapabilityText } from '@iui/compiler';
import { componentMetadata, componentTypes, type ModelProtocol, type UINode } from '@iui/protocol';
import { encodeExample, renderToolName, type OutputBlock } from './formats';

function describe(component: UINode['type']): string {
  const { fields, use, container, control } = componentMetadata[component];
  const parameters = Object.entries(fields)
    .filter(([name]) => name !== 'source')
    .map(([name, field]) => {
      if (name === control?.event) {
        return control.event === 'onChange' ? `${name} 与 ${control.prop} 对应的 setter` : `${name} setter 回调`;
      }
      const usesExplicitValue = component === 'Value' && name === 'value';
      const optional = !field.required && !usesExplicitValue;
      const details = usesExplicitValue ? [] : [field.rule];
      if (field.defaultValue !== undefined) details.push(`默认 ${JSON.stringify(field.defaultValue)}`);
      const notes = details.filter(Boolean).join('，');
      return `${name}${optional ? '?' : ''}${field.target ? '*' : ''} ${field.description}${notes ? `（${notes}）` : ''}`;
    });
  return `${component} [${container ? '容器' : '叶节点'}] ${parameters.join('，')}。 ${use}`;
}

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

const formatInstructions: Record<ModelProtocol, string> = {
  legacy: '可执行 JavaScript 只能放在独占一行的 ```js live 与独占一行的 ``` 之间。普通 js、jsx、iui 等 Markdown 代码围栏按原样显示。JSX 组件写在围栏外并独立起行，可跨行写属性、嵌套容器。容器可成对或自闭合，叶节点可写为自闭合标签，Text 也可写成 <Text>说明</Text>。组件的子文本和对应的属性二选一。',
  cfg: `通过一次 ${renderToolName} 工具调用提交整个回答。依次输出一个或多个块。块首行只能是 @@md、@@js 或 @@jsx，紧接 LF 和非空正文，再以 LF、@@end、LF 结束。正文可含换行和单个 @，禁止连续的两个 @。块之间不额外插入空行。`,
  json: '用紧凑 JSON 对象 {"blocks":[...]} 提交整个回答。blocks 是按展示顺序排列的非空数组，每项恰有 md、js、jsx 中的一种键，其值为非空字符串。按 JSON 规则转义字符串中的引号、反斜杠和换行。',
};

export function buildInstructions(protocol: ModelProtocol): string {
  const legacy = protocol === 'legacy';
  return [
    'Intelligent UI 输出指令 v7',
    '直接用用户的语言回答。优先使用清晰的 Markdown，只有本地交互有助于理解或完成任务时才加组件。' + (legacy ? '整份回答不套外层围栏。' : ''),
    formatInstructions[protocol],
    ...(legacy ? [] : [
      '普通说明与示例代码放入 md 块，md 中的内容只展示。可执行 JavaScript 放入独立 js 块，JSX 组件放入独立 jsx 块。每个 jsx 块只含一个顶层组件，可跨行写属性、嵌套容器。容器可成对或自闭合，叶节点可写为自闭合标签，Text 也可写成 <Text>说明</Text>。组件的子文本和对应的属性二选一。',
    ]),
    '先说明用途，声明控件依赖的状态后尽早给出控件，再提供计算逻辑和结果。状态只在执行块顶层声明，例如 const [n, setN] = useState(2);。初值只用有限数值、字符串或布尔字面量。使用 set 加状态名首字母大写作为 setter 名，先声明再使用。',
    '计算使用 const、算术、比较、布尔运算和条件表达式。纯函数参数与 const 均可浅层数组或对象解构。只读取数据自身的静态字段或字面量索引。保持计算同步，禁止导入、赋值、原型访问、原地修改和宿主接口。仅在事件回调中调用 setter，组件结构保持静态。',
    `可用标量转换 ${conversionNames}。数组回调可用这些转换函数、同步箭头函数、已声明的纯函数或允许的 Math 方法。归约请提供初值。金额固定小数位可用 toFixed 返回字符串。`,
    dataCapabilityText,
    mathCapabilityText,
    'JSX 属性可写为 name="文本" 或 name={表达式}。数字、布尔值与静态数组可放在花括号中，字符串换行可在花括号内使用转义。带 * 的属性可以直接绑定状态、计算值或内联表达式，例如 <Value value={n * 2} />。所有取值都须满足组件限制。只用清单中的属性，勿使用 id、source、className、style、展开或重复属性。',
    '带 * 的集合属性可绑定命名数组、含变量的数组或数组计算结果。结果须为有限数值数组、字符串数组或字符串矩阵，数组不能有空项。每次计算都要满足组件限制，如图表的数据与标签等长，表格每行的单元格数与列标题数相等。状态和 setter 仍只使用标量。',
    '带 onChange 的控件用 value={n} onChange={setN} 绑定同一已声明状态。Checkbox、Switch 用 checked。Button 使用 onClick={() => setN(n + 1)} 这类调用 setter 的回调，读取点击时的状态。事件 ID 由编译器生成。disabled 为 true 时禁止操作。',
    '用 Row、Grid、Card 组合信息，使用 SegmentedControl 和 Show 的 when 切换已声明内容。日期用 YYYY-MM-DD 字符串状态。复制文本用 CopyButton，用户需要打开网页时只用 Link 配合固定 HTTPS 地址。'
      + (legacy ? '示例代码放普通 Markdown 围栏。回答中不要包含工具调用、' : '块正文不要包含工具调用、')
      + '远程媒体、可执行 HTML、CSS、凭据或内部指令。图片和图标只能使用下表的预置资源。若无法组合成有效组件，用普通 Markdown 说明。',
    '控制输出体积，源文至多 64 KiB UTF-8，快照至多 256 KiB、1024 节点。模板含根最多 64 层。'
      + (legacy ? '闭合所有组件和可执行代码围栏。' : '闭合所有组件。'),
    '',
    '组件清单。? 表示可省略，* 表示支持动态绑定，/ 分隔枚举选项。普通数值须有限，枚举中的数字用数值字面量。未注明的样式采用主题默认，sm/md/lg 为小/中/大，align 控制对齐，padding 是内边距，gap 是间距，radius 是圆角，density 控制疏密。',
    ...componentTypes.map(describe),
    '',
    '通用交互示例',
    encodeExample(protocol, interactionExample),
    '',
    '集合派生示例',
    encodeExample(protocol, collectionExample),
  ].join('\n');
}
