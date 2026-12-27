## ADDED Requirements

### Requirement: 独立子树更新
系统 SHALL 在可证明内容、事件及外部依赖相同时复用未变化的子树。

#### Scenario: 独立子树更新验证
- **WHEN** 流式暂停时修改一行，随后新版本到达
- **THEN** 无关行稳定，依赖的数值和事件正确更新，输入不丢失
