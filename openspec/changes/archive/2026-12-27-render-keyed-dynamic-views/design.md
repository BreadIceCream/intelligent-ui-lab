# Design

## Context

现有 ScriptScope 只读取标量字面量，program.ts 只接受固定容器子节点，materialize 把结果写入静态字段。引擎只在 Worker 的短生命周期 QuickJS 内执行。参考 [OpenAI](https://openai.com/index/how-we-built-intelligent-ui/) 中的回答级状态与增量协调原则，具体程序格式为本项目设计。

## Goals / Non-Goals

支持嵌套记录、数组、逐项条件与事件、跨快照编辑和删除。保留现有协议与静态组件能力。暂不实现 React 组件生命周期、跨回答存储和模型自定义宿主组件。

## Decisions

1. 采用 [React 列表键](https://react.dev/learn/rendering-lists) 和[不可变数组更新](https://react.dev/learn/updating-arrays-in-state)。沿用 React 协调器与受控输入。状态归属 Client，按状态名和顶层类型合并。嵌套值通过有界纯数据通道。比较 [Immer](https://immerjs.github.io/immer/produce/) 后保留原生函数式 setter，避免额外的代理和跨引擎对象。
2. Server 使用 Babel AST 与 [JSX 工厂模式](https://babeljs.io/docs/babel-plugin-transform-react-jsx)，只转换组件边界。普通表达式留给 QuickJS。相较直接将 JSX 交给页面 React，可在 Shared 逐项限制可变字段、静态资源和写权限，不把任意回调交给页面。相比自研循环指令，map、filter、条件和局部作用域保持 JavaScript 语义。
3. 每个动态子表达式有稳定位置和模板目录。QuickJS 产出带模板引用、键、属性和子项的数据。Client 按模板与键路径分配身份，回填静态字段，整树校验后才交给 React。单行编辑先按当前树核对控件、事件、载荷，再用最新状态重建客体闭包，匹配稳定路径后仅执行目标事件。按授权验证写集，复算视图，原子提交。无须让客体常驻或跨线程传函数。
4. 保留 [QuickJS 中断和资源预算](https://github.com/justjake/quickjs-emscripten)。限定结构深度、节点数和输出字节，拒绝循环、保留字段、非数据值、重复键和跨模板事件。失败保留上次有效状态和树。源文、事件与记录按现行离线回放流程留存。

## Risks / Trade-offs

每次交互重算有开销，验收真实嵌套和重排。快照增加结构化状态与视图字段，旧消费者需一同更新。稳定业务键由模型提供，无法从外部证明其长期语义正确。超限拒绝候选，不截断数据。
