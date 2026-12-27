## ADDED Requirements

### Requirement: 原生回答程序事务

Client SHALL 在隔离的 QuickJS 中运行同步计算，限制资源与动态代码，输入使用状态副本，只有完整且合法的输出或事件写集合可提交。

#### Scenario: 更新和失败
- **WHEN** 流式暂停时用户输入，随后发布新程序或发生超时、求值异常
- **THEN** 新版本使用最新值，失败不修改已提交界面，下一次正常交互仍可工作
