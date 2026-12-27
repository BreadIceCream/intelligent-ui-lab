## ADDED Requirements

### Requirement: 条件展示分支的视图验证
Client SHALL 验证完整模板、输出与当前可见树，Show 隐藏子节点不因暂时缺少展示数据导致其他输入回滚。

#### Scenario: 空搜索
- **WHEN** 用户将搜索词从有匹配改为无匹配，随后清空
- **THEN** 空态出现，隐藏控件无法操作，清空后按当前数据恢复表格和图表

#### Scenario: 不合法的显示内容
- **WHEN** 条件成立但图表为空或输出越权
- **THEN** 拒绝候选并保留上次结果
