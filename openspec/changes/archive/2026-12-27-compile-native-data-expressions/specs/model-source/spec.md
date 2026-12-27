## ADDED Requirements

### Requirement: 计算能力与提示同步
Server SHALL 从编译器消费数据能力描述，区分可用计算和禁止的操作。

#### Scenario: 能力回归
- **WHEN** 使用实际模型指令生成的标准数据计算案例执行测试
- **THEN** 说明中可用的回调和数据操作能在隔离环境执行，失败可追溯到具体阶段和位置
