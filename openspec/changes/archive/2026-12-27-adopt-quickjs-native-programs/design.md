# Design

## Context

此前三个失败前缀能通过 v6 编译，但支持每个数据方法都要登记和翻译。替换目标是编译器中的语言实现，保留已经验证的 UI 契约。

## Goals / Non-Goals

允许原生局部 JavaScript 组合。自研边界限于作用域授权、安全、流式故障隔离、组件和事件。禁止宿主执行、模型动态导入、异步副作用及未授权状态修改。此轮不向模型开放任意 DOM、网络、动态 React 组件树或持久堆。

## Decisions

- 参考 [OpenAI 原文](https://openai.com/index/how-we-built-intelligent-ui/)，保留服务端构造回答程序、客户端运行、渲染器消费受控数据的三层结构。公开说明没有规定本项目必须使用的具体引擎或内部协议。
- 对比三种路径。继续维护逐方法翻译能提前发现部分错误，但重复了引擎职责。把全部 JSX 和事件闭包放进持久虚拟机可支持动态树，却需要额外的流式堆迁移、回滚和序列化设计。采用现有快照协议与原生计算，保留稳定 ID、回放、跨版本状态和事件门控。
- 用 [Babel traverse](https://babeljs.io/docs/babel-traverse) 处理作用域与引用，通过 [generator](https://babeljs.io/docs/babel-generator) 输出标准代码。只处理状态声明、事件绑定、越权能力和资源预算。局部数据操作、回调、循环、解构、调用链不逐个方法改写。
- Client 仍在 Worker 的独立 QuickJS 实例里执行。依据 [QuickJS](https://bellard.org/quickjs/quickjs.html) 与 [WASM 绑定](https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten/classes/QuickJSRuntime.md)，执行时间、堆、栈、输出及主线程终止各自有界。限制客体动态代码能力，状态和事件按声明读写，单次交互全部验证后提交。
- 完整块先解析，声明和 JSX 按顺序接入。保留未知依赖隔离；可确认的局部异常不泄漏无效状态，无效运行结果保留上次提交。以真实输出原文、离线攻击边界和复合业务回归，再做真实生成。

## Risks / Trade-offs

更多错误会移到运行期。采用只传数据的既有宿主接口、全新执行上下文和候选事务，测试取消与超限后下一次操作。新增逻辑不能依赖程序在两次求值之间保留局部变量，持久状态继续由回答管理。
