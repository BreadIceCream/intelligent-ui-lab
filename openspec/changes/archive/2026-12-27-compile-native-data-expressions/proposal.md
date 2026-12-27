# Proposal

## Why

真实首轮八题中有三题编译中断。Babel 可以解析这些写法，现有手工表达式翻译与提示、执行环境各自定义了一套调用规则。普通数据运算与权限违规同样导致整个脚本流停止。

## What Changes

- 按数据接收者、作用域及副作用定义计算能力。由 QuickJS 执行原生运算，限制模型对宿主或原型的访问。为模型指令与编译器提供同一份能力描述。
- 统一参数和局部绑定模式。可证明独立的数据能力错误进入依赖隔离。权限与预算出错仍拒绝。
- 保存通用回归和原失败样本的复验记录。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `server-compilation` 统一纯数据运算、回调、绑定及局部不可用处理。
- `model-source` 使模型接收的能力说明与执行入口一致。

## Impact

影响编译器、模型提示和测试。继续沿用 Worker 和 QuickJS，Server 不执行模型代码，不降低现有输出校验要求。
