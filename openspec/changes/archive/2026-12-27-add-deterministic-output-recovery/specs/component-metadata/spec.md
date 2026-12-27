## ADDED Requirements

### Requirement: 字段恢复策略
Shared SHALL 默认严格处理属性，仅为明确登记的视觉字段提供安全别名、规范字面量转换或省略规则。

#### Scenario: 视觉和行为区分
- **WHEN** size、tone 或 disabled、href、值与事件分别不合法
- **THEN** 仅前者可按契约降级，行为和权限不被放宽
