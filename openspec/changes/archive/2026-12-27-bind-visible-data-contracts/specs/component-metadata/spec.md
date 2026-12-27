## ADDED Requirements

### Requirement: 展示文案的动态绑定
共享契约 SHALL 允许状态和派生计算更新展示用标签，保持既有非空验证和固定事件、资源约束。

#### Scenario: 完成与撤销
- **WHEN** 用户切换任务状态
- **THEN** 同一控件的标签及禁用状态可以联动更新，事件身份保持稳定
