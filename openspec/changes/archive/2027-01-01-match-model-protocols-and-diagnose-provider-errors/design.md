## Context

模型信息读取和生成分别走 Models 与 Responses。DeepSeek 支持普通函数工具，但[接口说明](https://api-docs.deepseek.com/guides/responses_api/)限制 custom 工具名称。单次元数据查询不能证明生成参数可用。

## Goals / Non-Goals

让已知不兼容组合在发送前可见，让未知厂商保留协议选择。保持现有 Responses 传输与工具边界，不增加探针、不重试、不推测模型 ID。

## Decisions

- Shared 按规范化 origin 与协议返回限制原因，Client 在真实模式展示可选项，C 不可用时预选 A 并说明。Server 用已保存配置复核，拒绝绕过页面的 C 请求。
- SDK 状态与有限参数映射为安全提示，沿原错误事件交给页面。用户可恢复本轮问题自行修改，不覆盖已有草稿。
- 保留现有组件契约、模型查阅、状态隔离、修复预算与运行时权限。无新数据迁移。

## Risks / Trade-offs

兼容性可能随厂商更新。只维护可验证的限制，不根据域名片段扩大规则。离线模拟成功与故障，授权后单轮复验，不将厂商原始错误写入反馈。
