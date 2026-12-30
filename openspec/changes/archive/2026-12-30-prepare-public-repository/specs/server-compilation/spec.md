## MODIFIED Requirements

### Requirement: 编译混合内容

服务端 SHALL 按原顺序编译 Markdown、独立 JSX 元素与显式 js live 围栏中的同步 JavaScript，支持 useState、局部函数、数组计算、派生属性和受限 setter 回调，产出通过共享校验的完整程序，绝不在服务端求值模型代码。

#### Scenario: 独立文本和代码示例
- **WHEN** 逐段提供包含标题、列表和普通代码围栏的 Markdown，代码中含状态声明和标签
- **THEN** 仅产生 Markdown 内容，示例没有绑定、计算和副作用

#### Scenario: 复用组件
- **WHEN** 分别输入含前后说明的温度和配料用量源码
- **THEN** 顺序和嵌套与源文一致，两个结果均能使用现有客户端随输入更新

#### Scenario: 熟悉的代码与示例边界
- **WHEN** 普通 js、jsx 围栏中展示示例，另在 js live 中声明状态及数组，用 JSX 绑定受控输入、局部函数结果和文字子节点
- **THEN** 示例仅显示，执行部分能使用过滤、映射和求和，用户无需填写内部占位值。`iui` 围栏仅作展示
