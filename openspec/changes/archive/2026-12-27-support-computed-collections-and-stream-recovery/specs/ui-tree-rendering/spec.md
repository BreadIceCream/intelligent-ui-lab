## ADDED Requirements

### Requirement: 中文数学标签
公式组件 SHALL 排版数学表达式中可识别的中文文本，继续限制外部资源和非可信命令。

#### Scenario: 中文的上下分式
- **WHEN** 使用中文作为分子分母并用 frac 连接
- **THEN** 显示可读分数线与中文标签，语法损坏时仍回退到原文，不能因此启用远程加载或 HTML 扩展
