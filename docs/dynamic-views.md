# 动态视图与结构化状态

在模型实验页选择「文具采购单」「搬家检查表」或「借阅筛选」，可以验证同一份回答在本地增加、编辑、重排和删除项目。真实模式会发起生成请求。生成完成后，修改记录不需要再请求模型。

## 示例

以下是 CFG 协议的最小示例。静态容器内可以有多个独立表达式。每行使用稳定的业务 ID，行内事件接收新值，使用函数式 setter 更新对应记录。

```jsx
@@js
const [items, setItems] = useState([{id:"book", title:"读书", done:false}]);
const [next, setNext] = useState(1);
@@end
@@jsx
<Card>
  <Button label="添加" onClick={() => {
    setItems(prev => [...prev, {id:String(next), title:"任务 " + next, done:false}]);
    setNext(n => n + 1);
  }}/>
  {items.map(item =>
    <Row key={item.id}>
      <Checkbox label={item.title} checked={item.done}
        onChange={done => setItems(prev => prev.map(t => t.id === item.id ? {...t, done} : t))}/>
      <Button label="移除" onClick={() => setItems(prev => prev.filter(t => t.id !== item.id))}/>
    </Row>
  )}
  {items.length === 0 && <Text content="暂无任务"/>}
</Card>
@@end
```

## 选择成熟技术的依据

[OpenAI 的工程说明](https://openai.com/index/how-we-built-intelligent-ui/) 提到客户端保留回答级状态和组件身份。本项目已有服务端 Babel、客户端 QuickJS 与 React，三者各自承担一项工作。

| 技术选择 | 采用方式 | 取舍 |
| --- | --- | --- |
| [Babel JSX 转换](https://babeljs.io/docs/babel-plugin-transform-react-jsx) | 使用已有 Babel AST 和生成器，将组件节点转成项目专用工厂调用。保留普通函数、循环和闭包语义 | 通用 JSX 插件可配置工厂，但仍需额外提取属性目录、事件写集和输入位置。在现有遍历中完成，未引入第二套 JSX 编译管线 |
| [QuickJS WASM](https://github.com/justjake/quickjs-emscripten) | 每次重建客体局部对象，函数从不跨线程。仅授权的输出可返回结构化数据 | 能撤销失败交互，代价是事件和渲染需要重算。每个动态表达式单独求值，相关行尽量放在同一表达式内 |
| [React 列表协调](https://react.dev/learn/rendering-lists) | 渲染器沿用节点 ID 作为 React key。动态 ID 含静态位置及祖先的模板号和业务键 | 排序不改变键。不同分组可重复使用相同的局部 ID。使用数组下标作键无法保证重新排序后的身份 |
| [原生数组更新](https://react.dev/learn/updating-arrays-in-state) 与 [Immer](https://immerjs.github.io/immer/produce/) | 采用 map、filter、对象展开与函数式 setter | 无需引入可变代理，原状态被冻结。状态以外的临时集合仍可局部修改 |

## 一次编辑如何生效

1. [编译器](../packages/compiler/src/dynamic-view.ts) 识别静态容器里的 JSX 子表达式，登记每个允许的组件类型、静态属性、可绑定字段和写入集合。脚本中不能导入模块或直接调用宿主组件。
2. [Shared](../packages/protocol/src/validate-views.ts) 校验插入位置和模板。客户端收到程序后按当前状态求值，得到只含模板号、可选键、动态字段和子项的记录。宿主补齐静态属性与事件 ID，再校验实际树。
3. [控制器](../packages/runtime/src/controller.ts) 只接受当前版本和当前树上启用的事件。按稳定路径在 QuickJS 中重建闭包，执行对应回调。校验写入后，用候选状态重新计算整树。校验通过才提交状态、界面和事件绑定。
4. 行被删除后旧事件立即失效。即使后续重用了同一个业务键，新实例也会得到新的事件 ID。生成中追加内容时，保留相同状态名与顶层类型的当前值。

## 边界

- 状态字面量支持有限数值、布尔、字符串、稠密数组、普通记录。字段值不能是 null、undefined、函数、访问器或循环引用。更新不得改变顶层种类。条件分支可以用 null 表示不显示。
- 动态表达式写在静态容器内。列表根必须有非空稳定键，最多 128 个 UTF-16 码元。数值键转字符串，同层不得重复。普通字段和资源仍由组件目录决定。使用 Text 展示行内文本，Markdown 说明放在独立块。
- 状态和结构化输出分别有 64 KiB、32 层、4096 个条目的上限。动态结果的数据结构本身占用层级与条目，可能先于整树 1024 个节点的限制触顶。失败保留最近一次有效界面，首版失败时没有可保留结果。
- 这是按需重建视图的方案。没有常驻客体、任意 HTML、动态加载第三方组件或任意 React Hooks。运行时不能推断业务键是否始终指向同一条记录。

## 复核

先运行 [嵌套交互测试](../packages/compiler/src/keyed-integration.test.ts) 和 [浏览器测试](../tests/e2e/dynamic-views.spec.ts)，再按[真实模型评测](model-evaluation.md)检查原文与最终界面。

在项目根目录运行 `node tests/live/benchmark-views.mjs`，分别对 10、50、100 行列表执行 15 次勾选，每次核对目标行。它计入事件求值、状态校验和结果树重建，未计入浏览器 Worker 通信和绘制。本次独立运行的中位数约为 17、46、88 毫秒。并行测试时 100 行一度达到 447 毫秒。硬件、测试负载和运行器会影响结果，不能把这一组数据当作性能承诺。

界面等待未来声明时，只推迟相应的动态表达式。同一容器中已经就绪的静态输入和其他动态列表可先显示。到达流末尾仍缺少声明时生成诊断，保留独立部分。

## 交互性能与等价性

编译器逐次解析 Markdown 流尾。只有追加内容、已消费的元素范围不变、上一版无隔离和修复时，才跳过重复构建。完整结束、替换源码或需要报告修复时，仍走完整流程。

QuickJS 按输出契约生成有界 JSON。Worker 直接转发这段文本，宿主对字节、字段、类型和嵌套重新校验。记录来源缓存只保存对象是否已通过内部槽检查，后续仍检查属性描述符、原型和实际值。自定义引擎可保留对象接口。事件继续在新的隔离上下文执行。

控制器先校验候选树，再复用同一父级下键、组件类型、属性及子项均未变化的冻结节点。重排时按键查找，不依赖行号。React 使用 memo，临时输入只复制编辑路径。版本更改时更新回调，引用另一个控件的读数独立订阅来源。

本地以提交 `e032f68` 为基线，前后版本同进程交替处理相同输入。每次勾选后都比较完整树与状态。下表各档每版 16 次，统计排序后第 9 个样本。数值仅用于同次对照，不与前述独立运行绝对值比较。

| 列表规模 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 10 行 | 67.3 ms | 42.7 ms |
| 50 行 | 222.0 ms | 78.8 ms |
| 100 行 | 414.0 ms | 124.6 ms |

使用真实文具采购单回答的原始增量，逐次核对程序输出。Markdown 协议 954 段的编译总耗时中位数从 8.29 秒降到 2.95 秒，JSON 和 CFG 已按完整块编译，差异很小。模型生成耗时不计入编译。
