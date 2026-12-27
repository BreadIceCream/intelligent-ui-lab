# Design

## Context

Server 的 repairAttributes 只访问 JSXElement 的直接子元素，遇到表达式就停止。动态组件和静态组件使用同一 Shared 目录。

## Goals / Non-Goals

同一规则覆盖嵌套列表与条件中的可选视觉字面量，不允许对必需属性、表达式、事件或资源做推测。

## Decisions

沿 Babel VISITOR_KEYS 遍历容器子表达式，遇到 JSX 元素转交原有处理器。仅复制变动路径，保留原位置和不可变解析缓存。客户端与严格入口维持现状。真实回答同时核对原文、修复记录、有效源码与交互。

## Risks / Trade-offs

限制遍历深度，避免过深源文造成栈溢出。使用同一修复数量与字节预算，禁止新增模型请求来修复展示属性。
