## ADDED Requirements

### Requirement: 可选的修复请求限制

Server SHALL 独立解析修复超时与最大输出，缺失或空白时省略对应 SDK 选项，始终保留主回答取消信号。

#### Scenario: 留空时等待修复
- **WHEN** 两项均留空且主回答达到总时限
- **THEN** 不设置修复专属计时器或最大输出，终止在途修复并保留已发布结果

#### Scenario: 独立配置
- **WHEN** 只填写其中一个有效正整数
- **THEN** 仅对应的限制生效，另一个保持省略
