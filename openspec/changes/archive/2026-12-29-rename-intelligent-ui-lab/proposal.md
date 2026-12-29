# Proposal

## Why

项目名称需要与 OpenAI 的 Intelligent UI 工程文章保持一致。目录也参与本机设置的隔离，直接改名会让现有用户找不到已保存的配置。

## What Changes

- **BREAKING** 统一显示名为 `Intelligent UI Lab`，仓库目录、根包及本机设置命名空间统一为 `intelligent-ui-lab`。同步更新文档、配置、浏览器断言和标题。
- 本次更名时，核对并仅迁移当前工作副本在本机的设置。保留现有用户权限和受保护的凭据，避免后续版本自动探测其他副本。
- 保留 `@iui`、`IUI` 和现行协议、离线回放、版本历史及原始试验记录。项目简称不变。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 保持目录品牌、页面标题与项目名称一致，并验证更名后本机模型设置的隔离和可用性。

## Impact

涉及 Client 导航、Server 设置目录、根包、项目路径、OpenSpec 和文档。对应模型实验入口及本机配置验收，不改变组件、模型请求或 JavaScript 能力。外部工具如使用旧绝对路径，需改用新目录。
