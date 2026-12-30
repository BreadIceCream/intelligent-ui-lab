# Design

## Context

[Models.retrieve](https://developers.openai.com/api/reference/resources/models/methods/retrieve/) 和当前 Node SDK 的 Model 只返回基础信息。模型列表也没有推理档位。连通测试不能用来推断推理强度。[GPT-6 Luna 参考](https://developers.openai.com/api/docs/models/gpt-6-luna)列出 none、low、medium、high、xhigh、max；其他系列不完全相同。沿用 [Responses reasoning](https://developers.openai.com/api/docs/guides/reasoning/) 的字段和值。产品未选择时由上游决定默认行为。

## Goals / Non-Goals

- 实验页按模型独立选择本次主生成强度，自动修复在设置内独立选择模型与强度。可看出当前选择，切换不会让参数串到不兼容的模型。
- 不调用生成接口探测，不给用户增加评测选项，不修改个人配置或密钥位置。

## Decisions

- 模型查询未提供可用强度，Shared 只定义 low、medium、high、xhigh、max 五档。主生成、修复及评测共用同一集合。未指定时省略请求字段，恢复默认作为独立操作。
- Client 统一模型与推理选择入口，键盘可操作，窄屏不遮住发送。主选项跟随本页模型，不写入配置。设置中修复只能选择列表中的 ID，原先未指定修复模型时继续兼容跟随本次主模型，保存新配置时只展示和选择实际模型 ID，强度不继承。删除、重命名、重排模型时校验引用。
- Server 审核真实请求及持久化配置，SDK 中分别映射 reasoning.effort。请求层与配置更新不允许无效档位或列表外 ID。原配置或显式导入含额外修复 ID 时兼容读取，避免覆盖未显示的密钥，不更改密钥管理。按字段给出安全错误，失败不自动切换或降档。
- Developer 独立批次在后续评测变更用命令参数设置模型、推理强度和修复选项。以 SDK 实际发出的请求核对，不复用网页草稿。

## Risks / Trade-offs

- 统一五档表达产品允许提交的设置，具体型号可能只接受其中一部分。不按 ID 猜测支持能力。上游对模型、账户或地区的拒绝单独记录。
- 更强推理可能延长耗时。选中强度不增删输出限制，不提供以降档换成功的隐式重试。
