## ADDED Requirements

### Requirement: 动态子表达式
系统 SHALL 支持结构化字面量和容器中的动态 JSX，将 JavaScript 运算保留在隔离程序中。

#### Scenario: 动态子表达式验收
- **WHEN** 三种协议分别提交相同的列表、条件和嵌套组件
- **THEN** 生成带静态权限的视图程序，拒绝未登记标签及未授权资源
