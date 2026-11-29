> [!FOCUS] 为什么从 Chat Completions 迭代到 Responses？
> **Chat Completions 以“生成下一条 assistant 消息”为中心；Responses 以“完成一段包含推理、工具与输出的工作”为中心。** 当任务从问答变成长程 Agent，类型化事件、推理状态续接和工具执行边界就比字段简洁更重要。

![Chat Completions 与 Responses：从消息补全到工作流协议](./assets/openai-api-evolution.svg)

## 1. 为什么仅给消息增加字段不够？

| 任务变化 | Chat Completions 的集成方式 | Responses 的设计回应 | 实际收益 |
|---|---|---|---|
| 一问一答 → 多步任务 | 从 `assistant.content` 与 `tool_calls` 还原动作 | `output[]` 分别承载 message、reasoning、工具调用 | 每种动作有独立身份与生命周期 |
| 一次函数调用 → 搜索、读文件、运行代码 | 应用搭工具执行循环与结果适配 | 统一接入托管工具与自定义工具 | 托管工具可在一次请求中完成多步调用 |
| 聊天记录 → 推理过程续接 | 客户端保存并选择重放消息 | 引用历史响应，或回放含加密推理的 Items | 保留模型继续工作所需的状态 |
| 短对话 → 长任务 | 自行截断或写文本摘要 | 提供原生压缩和不透明压缩 Item | 为有限上下文窗口提供续接机制 |
| 文本打字机 → 任务进度界面 | 解析统一 chunk 中不同 delta | 按文本、工具参数、Item 生命周期订阅事件 | 展示进度与调试状态更直接 |

这是协议建模的演进：把原先散落在客户端适配层里的职责，部分纳入统一接口。它不改变模型权重，也不替应用执行所有业务逻辑。上述收益是架构分析；官方同样将 Responses 定位为面向 Agent 的接口，并推荐新项目采用。[官方迁移说明](https://developers.openai.com/api/docs/guides/migrate-to-responses)

## 2. 放在一起看：关键字段与能力

| 维度 | Chat Completions | Responses |
|---|---|---|
| HTTP 路径 | `/v1/chat/completions` | `/v1/responses` |
| 输入 / 输出 | `messages[]` → `choices[].message` | `input` → `output[]` 类型化 Items |
| 指令 | `system` / `developer` 消息，依模型支持 | `developer` 消息可放常驻规则；`instructions` 引导本次响应 |
| 工具定义 | `{type:"function", function:{name, parameters}}` | `{type:"function", name, parameters}` |
| 工具结果 | `role:"tool"` + `tool_call_id` | `type:"function_call_output"` + `call_id` |
| 参数编码 | `arguments` 是 JSON 字符串 | 同样是 JSON 字符串，仍需拼接、解析和校验 |
| 结构化输出 | `response_format` | `text.format`；两者均有模型支持限制 |
| 历史续接 | 客户端提交所需消息历史 | 手动 Items / `previous_response_id` / Conversations |
| 推理状态 | 支持推理模型，但不提供相同的 reasoning Item 续接接口 | reasoning Item 与加密推理回放；依模型能力 |
| 流式 | `choices[].delta`、`finish_reason`、`[DONE]` | `response.*` 类型事件；完成、失败、不完整分别处理 |
| 工具生态 | 自定义函数成熟；特定搜索模型也可联网 | 更完整的托管搜索、文件检索、代码执行、MCP 等接口 |
| 多候选结果 | 支持 `n`，依模型限制 | 无 `n`；需要分别发请求 |

字段映射见[迁移指南](https://developers.openai.com/api/docs/guides/migrate-to-responses)，结构化输出边界见[官方说明](https://developers.openai.com/api/docs/guides/structured-outputs)，搜索例外见[Web search](https://developers.openai.com/api/docs/guides/tools-web-search)。

## 3. 为什么更适合 Agent，但不保证总是更快、更便宜？

```mermaid
flowchart LR
    A["保留 reasoning 与工具上下文"] --> B["减少重复推理的机会"]
    C["托管工具在服务端循环"] --> D["减少应用往返与编排代码"]
    E["稳定前缀 + 缓存命中"] --> F["降低重复前缀计算与费用"]
    G["压缩有效上下文"] --> H["控制长任务的窗口占用"]
    B --> I["收益随模型、任务与实现变化"]
    D --> I
    F --> I
    H --> I
```

**推理连续性**来自保留模型需要的 reasoning Items；只保存最终文本会丢掉这部分可续接状态。可读 summary 是摘要，加密状态也不是可供应用解密的完整思维链。[推理模型指南](https://developers.openai.com/api/docs/guides/reasoning)

**少传历史不等于少算历史**：`previous_response_id` 简化请求体，链中历史输入仍参与计费；缓存命中和压缩才分别影响重复计算与上下文规模。切换端点不能直接推出固定性能提升。[会话状态](https://developers.openai.com/api/docs/guides/conversation-state)、[Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## 4. 什么时候值得迁移？

| 情况 | 建议 | 原因与代价 |
|---|---|---|
| 新建 OpenAI Agent、多工具推理、长任务 | 优先 Responses | 原生机制完整；需建设 Item 与事件处理 |
| 现有简单问答或结构化抽取运行稳定 | 按收益渐进迁移 | 两者都能完成，先比较实际质量、费用与延迟 |
| 需要多供应商 / 本地推理兼容 | 保留 Chat 适配层 | Chat 风格兼容广，但扩展字段并不完全一致 |
| 数据需由客户端控制 | 评估 Responses 无状态模式 | 使用 `store:false` 并自行保存和回放 Items |
| 依赖 `n` 或特定音频能力 | 逐项核对再迁移 | 能力由端点和模型共同决定，并非简单超集 |

迁移时依次改 **输入输出映射 → 工具结果配对 → SSE 分发 → 历史策略**；用同一批任务回归质量、工具正确率、首字延迟与 token 用量。Chat Completions 仍受支持，采用 Responses 的理由应是具体工作流收益。[官方迁移指南](https://developers.openai.com/api/docs/guides/migrate-to-responses)

继续阅读：[Responses 总览](#/llm-protocols/openai-responses) · [同一天气工具完整对照](#/llm-protocols/openai-responses/tools-and-streaming) · [状态、计费与压缩](#/llm-protocols/openai-responses/state-and-compaction) · [Chat Completions 报文](#/llm-protocols/openai-chat-completions)。

*核对日期：2026-11-29；以 OpenAI 公开 API 为边界，第三方兼容接口与 Agent 内部扩展另行区分。*
