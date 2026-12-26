# Design

## Context

现有 Shared 校验 v1 程序，Client 控制器和 QuickJS 负责试算与提交。固定程序由 fixtures/runtime.ts 手写。本次新增从文本到同一协议的 Server 入口。

## Goals / Non-Goals

**Goals** 复用协议和默认值，允许部分输出，支持固定分块回放。
**Non-Goals** 通用 JSX、任意 JS、网络分发和真实模型。

## Decisions

- 源文默认 Markdown。独占一行的三反引号 iui 围栏内，每行一个完整语句或标签。普通代码围栏保持字面值。用明确分隔替代猜测 Markdown 中的尖括号。换行提交，结束时严格检查围栏与容器。
- 温度示例按下列顺序放入 iui 围栏，支持 JSON 字面量、状态引用、输出引用及受控变更绑定。派生式只允许白名单算术、比较、条件与状态读取。输出用显式初值构造合法模板。Server 只做静态分析。

```text
state s1 = 20
<Slider label="摄氏温度" value={s1} onChange={s1} />
derive fahrenheit = state.s1 * 1.8 + 32
<Box>
<Value value={fahrenheit} fallback={68} unit="°F" />
</Box>
```

- parser 产生带行号的文本、标签与声明。compiler 按回答编译整个前缀，按出现顺序分配稳定节点和事件，显式状态名直接保留。绑定交由 validateProgram 复核，宿主保留全部用户值。V2 修改输入后 V3 只添加计算和容器，V4 才追加结果。比较有效载荷后再分配版本。
- 严格限制原文体积和嵌套。会话支持追加、结束和替换修复。出错只交付阶段及位置等诊断，上一份合法快照留在调用方。UTF-8 跨块由流式解码器处理。

## Risks / Trade-offs

完整重编译容易核对身份，短块很多时成本较高。用 5 KB 样本测量，后续传输可合并小块。静态白名单限制表达能力，复杂计算仍须经过客户端隔离和复核。

## Migration Plan

新增两个工作区包，客户端和 v1 契约不变。回退时可继续使用固定程序回放。
