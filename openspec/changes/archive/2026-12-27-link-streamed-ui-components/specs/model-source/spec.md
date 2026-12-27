## ADDED Requirements

### Requirement: 多组件输出说明
模型指令 SHALL 允许显式 JSX 块中的独立并列组件，推荐先提供声明以便较早交互。

#### Scenario: 真实原文复核
- **WHEN** 重编含多根、后置脚本或条件图标的原始记录
- **THEN** 可以独立核对逐片结果和最终交互，保留原始失败成绩
