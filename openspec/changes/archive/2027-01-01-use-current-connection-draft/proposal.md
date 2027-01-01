# Proposal

## Why

替换密钥不需要额外的移除状态。用户应能在保存前直接测试当前表单中的服务和凭据。

## What Changes

取消移除和撤销入口，试连与保存共用当前连接参数的读取和校验。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- model-source 的本机连接设置。

## Impact

影响设置页和对应验收标准。保留本机存储、复用确认、取消及服务端接口。
