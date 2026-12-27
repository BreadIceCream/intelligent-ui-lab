# Proposal

## Why

修复请求在配置为空时仍强制使用 20 秒和 2048 token，影响模型实验的可控性。

## What Changes

移除修复请求两项隐式限制，同步本地配置、模板、专项脚本和说明。保留主回答总时限、取消与目标预算。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-source` 明确独立修复请求可选限制的留空和显式配置语义。

## Impact

仅涉及 Server、环境配置和离线验证，客户端协议保持不变。
