![三大主流大模型推理协议架构对比](./assets/llm-protocols-arch.svg)

## 模型要求查天气时，应用会收到什么？

| 接口 | 模型提出调用 | 应用执行完怎样回传 |
|---|---|---|
| Chat Completions | 助手消息里的 `tool_calls` | 用 `tool_call_id` 关联工具消息 |
| Responses | 输出列表中的 `function_call` 条目 | 提交带相同 `call_id` 的 `function_call_output` |
| Anthropic Messages | 回复内容中的 `tool_use` 块 | 将 `tool_result` 放进后续用户消息 |

以自定义函数为例，模型生成参数，应用查询天气并回传结果。接入另一个接口时，先把这两次往返对齐，再处理流式事件和历史续接。

## 运行时怎样选择接口

- **[Codex 架构设计解析](#/codex/overview)**：主力引擎绑定 [OpenAI Responses 协议](#/llm-protocols/openai-responses)，其 [远端压缩 V2 与后台投机预压缩](#/codex/core/compaction) 直接建立在 `/responses/compact` 之上；本地 Ollama / LM Studio 兼容层走 [Chat Completions 兼容路径](#/llm-protocols/openai-responses/weather)。
- **[OpenClaw 架构设计解析](#/openclaw/overview)**：[Agent Loop](#/openclaw/agent-loop) 在自身适配层管理续跑与终止，需与公开 Responses API 字段区分；在 [Session Pruning 与压缩](#/openclaw/agent-loop/compaction) 中，Anthropic 直连路由委托 [Anthropic Messages](#/llm-protocols/anthropic-messages) 的服务端 `clear_tool_uses`，OpenAI 直连路由则兼容 `/responses/compact`。
- **越过 HTTP 协议边界往下看**：这些协议字段如何落入推理引擎的 Prefix Caching、连续批处理、受约束解码与 SSE 流式解析，详见 [大模型推理引擎解析：全景与物理模型](#/inference-engines/overview) 与 [三家引擎源码架构横评](#/inference-engines/three-engines-architecture)。

OpenAI 部分核对于 2026-11-29：[官方迁移指南](https://developers.openai.com/api/docs/guides/migrate-to-responses) · [Compaction](https://developers.openai.com/api/docs/guides/compaction)。表格用于机制对照，具体模型和供应商兼容实现需另行核对。
