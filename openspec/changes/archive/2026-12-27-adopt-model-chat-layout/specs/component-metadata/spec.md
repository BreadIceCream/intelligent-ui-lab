## ADDED Requirements

### Requirement: 数值强调色
Value SHALL 支持以 accent 表达主题强调色，静态与动态属性沿用同一目录，不改变计算、精度或单位。

#### Scenario: 展会剩余天数
- **WHEN** 提交带 tone="accent" 的天数读数并修改时长
- **THEN** 合法强调色无需修复，读数更新；其他未登记样式仍按视觉修复规则处理
