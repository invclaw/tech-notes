> [!FOCUS] 一句话看懂三大协议的演进
> 从 **Chat Completions**（老牌聊天补全，全行业通用）→ **Responses API**（OpenAI 新一代 Agent 协议，Item 化 + 服务端压缩）与 **Anthropic Messages**（强内容块模型 + 显式缓存断点 + 服务端工具清理），本质都是为了解决**长程多工具 Agent 的低延迟、思维链续接与上下文膨胀**问题。

![三大主流大模型推理协议架构对比](./assets/llm-protocols-arch.svg)

## 阅读顺序

| 先了解什么 | 入口 |
|---|---|
| OpenAI 两代 API 的差异、演进动机与迁移选择 | [OpenAI：Chat Completions 与 Responses](#/llm-protocols/openai-responses) |
| Claude 的内容块、缓存与上下文治理 | [Anthropic Messages](#/llm-protocols/anthropic-messages) |

OpenAI 章节内再按需深入工具代码或状态管理；字段对照集中在该章，避免在全景页重复展开。

## 在真实 Agent 中的落地映射

- **[Codex 架构设计解析](#/codex/overview)**：主力引擎绑定 [OpenAI Responses 协议](#/llm-protocols/openai-responses)，其 [远端压缩 V2 与后台投机预压缩](#/codex/core/compaction) 直接建立在 `/responses/compact` 之上；本地 Ollama / LM Studio 兼容层走 [Chat Completions 兼容路径](#/llm-protocols/openai-responses/tools-and-streaming)。
- **[OpenClaw 架构设计解析](#/openclaw/overview)**：[Agent Loop](#/openclaw/agent-loop) 在自身适配层管理续跑与终止，需与公开 Responses API 字段区分；在 [Session Pruning 与压缩](#/openclaw/agent-loop/compaction) 中，Anthropic 直连路由委托 [Anthropic Messages](#/llm-protocols/anthropic-messages) 的服务端 `clear_tool_uses`，OpenAI 直连路由则兼容 `/responses/compact`。
- **越过 HTTP 协议边界往下看**：这些协议字段如何落入推理引擎的 Prefix Caching、连续批处理、受约束解码与 SSE 流式解析，详见 [大模型推理引擎解析：全景与物理模型](#/inference-engines/overview) 与 [三家引擎源码架构横评](#/inference-engines/three-engines-architecture)。

OpenAI 部分核对于 2026-11-29：[官方迁移指南](https://developers.openai.com/api/docs/guides/migrate-to-responses) · [Compaction](https://developers.openai.com/api/docs/guides/compaction)。表格用于机制对照，具体模型和供应商兼容实现需另行核对。
