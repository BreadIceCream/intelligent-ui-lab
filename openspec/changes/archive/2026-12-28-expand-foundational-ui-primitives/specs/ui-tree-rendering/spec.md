## ADDED Requirements

### Requirement: 基础组件扩展与独立体验

客户端 SHALL 实现 Stack、Spacer、ScrollArea、AspectRatio、NumberInput、RangeSlider、MultiSelect、Combobox、Tabs、Tooltip、Popover、Dialog、Spinner、Skeleton、Alert、AreaChart 和 ScatterChart 的注册与渲染。每项均有可查看的默认及自定义样本，支持浅深主题、窄屏和放大文字。

#### Scenario: 对照和组合

- **WHEN** 单独选择每个组件，切换两个预设，再在组合样本里修改范围、筛选或价格
- **THEN** 视觉层次清楚且没有页面横向溢出。输入后的读数、数据或反馈能按条件变化。布局组件可以嵌套，长内容在指定区域内滚动

#### Scenario: 浮层和标签面板

- **WHEN** 键盘操作选项、切换标签、打开提示或对话框，再用 Escape 关闭或在流中隐藏父分支
- **THEN** 只有当前面板可以操作。按键、焦点和滚动作用于当前层，关闭后恢复合理焦点，卸载时清理浮层。点击不出现额外高亮，键盘焦点可辨

#### Scenario: 图形和资源

- **WHEN** 按数值、文本列排序，读取面积图、散点图，或等待本地图片加载及失败
- **THEN** 表格可键盘排序并恢复原序，图形保留可读的数值替代且可随状态更新，越界或形状错误的数据会被拒绝。图片保持占位和替代文字，不对未登记资源发起请求
