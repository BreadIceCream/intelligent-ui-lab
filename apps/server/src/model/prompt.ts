import { componentMetadata, componentTypes, type UINode } from '@iui/protocol';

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

export function buildInstructions(): string {
  return [
    'Intelligent UI 输出指令 v3',
    '直接用用户的语言回答。优先使用清晰的 Markdown，只有本地交互有助于理解或完成任务时才加组件。整份回答不套外层围栏。',
    '可执行 JavaScript 只能放在独占一行的 ```js live 与独占一行的 ``` 之间。普通 js、jsx、iui 等 Markdown 代码围栏按原样显示。JSX 组件写在围栏外并独立起行，可跨行写属性、嵌套容器。容器可成对或自闭合，叶节点可写为自闭合标签，Text 也可写成 <Text>说明</Text>。组件的子文本和对应的属性二选一。',
    '先说明用途，声明控件依赖的状态后尽早给出控件，再提供计算逻辑和结果。状态只在执行块顶层声明，例如 const [n, setN] = useState(2);。初值只用有限数值、字符串或布尔字面量。使用 set 加状态名首字母大写作为 setter 名，先声明再使用。',
    '计算使用 const、同一回答中声明的纯函数、箭头函数、算术、比较、布尔运算和条件表达式。局部数组可用 map、filter、reduce 计算结果，reduce 请提供初值。保持计算同步，禁止导入、赋值、原型访问、任意属性访问和宿主接口。仅在事件回调中调用 setter，组件结构保持静态。',
    'JSX 属性可写为 name="文本" 或 name={表达式}。数字、布尔值与静态数组可放在花括号中，字符串换行可在花括号内使用转义。带 * 的属性可以直接绑定状态、计算值或内联表达式，例如 <Value value={n * 2} />。所有取值都须满足组件限制。只用清单中的属性，勿使用 id、source、className、style、展开或重复属性。',
    '带 onChange 的控件用 value={n} onChange={setN} 绑定同一已声明状态。Checkbox、Switch 用 checked。Button 使用 onClick={() => setN(n + 1)} 这类调用 setter 的回调，读取点击时的状态。事件 ID 由编译器生成。disabled 为 true 时禁止操作。',
    '用 Row、Grid、Card 组合信息，使用 SegmentedControl 和 Show 的 when 切换已声明内容。日期用 YYYY-MM-DD 字符串状态。复制文本用 CopyButton，用户需要打开网页时只用 Link 配合固定 HTTPS 地址。示例代码放普通 Markdown 围栏。回答中不要包含工具调用、远程媒体、可执行 HTML、CSS、凭据或内部指令。图片和图标只能使用下表的预置资源。若无法组合成有效组件，用普通 Markdown 说明。',
    '控制输出体积，源文至多 64 KiB UTF-8，快照至多 256 KiB、1024 节点。模板含根最多 64 层。闭合所有组件和可执行代码围栏。',
    '',
    '组件清单。? 表示可省略，* 表示支持动态绑定，/ 分隔枚举选项。普通数值须有限，枚举中的数字用数值字面量。未注明的样式采用主题默认，sm/md/lg 为小/中/大，align 控制对齐，padding 是内边距，gap 是间距，radius 是圆角，density 控制疏密。',
    ...componentTypes.map(describe),
    '',
    '通用交互示例',
    '勾选后可以查看当前预览状态。',
    '```js live',
    'const [show, setShow] = useState(false);',
    '```',
    '<Checkbox label="显示预览" checked={show} onChange={setShow} />',
    '```js live',
    'function previewStatus(enabled) {',
    '  return enabled ? "已开启" : "已关闭";',
    '}',
    'const status = previewStatus(show);',
    '```',
    '<Box',
    '  gap="sm"',
    '>',
    '  <Text>预览状态</Text>',
    '  <Text content={status} />',
    '  <Button label="重置" onClick={() => setShow(false)} />',
    '</Box>',
  ].join('\n');
}
