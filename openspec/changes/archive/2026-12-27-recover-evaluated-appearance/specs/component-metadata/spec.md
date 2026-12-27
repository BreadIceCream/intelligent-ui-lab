## ADDED Requirements

### Requirement: 可选外观的统一处理

Shared SHALL 对静态字面量与运行时产生的同类有界标量使用相同的外观规则。只对已登记且可省略的视觉字段允许别名、规范值或默认外观。保留严格入口。

#### Scenario: 不同来源的同一取值

- **WHEN** 静态或动态 size 产生 large，tone 产生未登记色调，带行为默认值的 Badge 省略了非法 tone
- **THEN** size 规范为 lg，非法色调恢复默认外观，Badge 使用 neutral，不修改模型原文和表达式

#### Scenario: 行为与资源限制继续生效

- **WHEN** required、disabled、事件、未获准的资源或非有限数值违反契约
- **THEN** 拒绝非法候选，不能靠省略属性或授予额外权限恢复
