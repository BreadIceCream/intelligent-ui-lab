## ADDED Requirements

### Requirement: 预置图标的展示绑定
Shared SHALL 允许按钮预置图标和图标组件名称使用状态或派生字符串，实际可用值限定在本地图标目录。

#### Scenario: 任务完成后图标改变
- **WHEN** 点击任务按钮切换完成状态
- **THEN** 标签和预置图标同时更新，保留事件身份；未登记图标不能呈现
