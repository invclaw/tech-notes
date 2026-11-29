> [!FOCUS] 定位
> **`POST /v1/chat/completions`** 是全行业通用“最小公约数”（Ollama、vLLM、几乎所有开源和国产模型都兼容）。特点：**生成调用不自动续接历史、以消息组织上下文、按 chunk 聚合流式输出**。消息本身仍可承载多模态内容与工具调用。
> 并排阅读：[为什么演进到 Responses](#/llm-protocols/openai-comparison) · [同场景双 API 工具示例](#/llm-protocols/openai-responses/tools-and-streaming)。

## 1. 请求与返回完整示例（调用工具场景）

```mermaid
sequenceDiagram
    participant C as Agent 客户端
    participant S as Chat Completions 服务端（无状态）
    C->>S: 第 1 轮：全量 [system, user] + tools[]
    S-->>C: 流式 choices[0].delta 碎片 → finish_reason: tool_calls
    Note over C: 执行 get_weather("上海")
    C->>S: 第 2 轮：全量重传 [system, user, assistant(tool_calls), role:tool]
    S-->>C: 最终文本回复 → finish_reason: stop
```

### ① 第 1 轮请求（客户端全量发送历史 + 工具定义）
```json
{
  "model": "gpt-4.1",
  "messages": [
    { "role": "system", "content": "你是一个简洁的助手。" },
    { "role": "user", "content": "帮我查一下上海天气" }
  ],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_weather",
        "description": "查询指定城市天气",
        "parameters": {
          "type": "object",
          "properties": { "city": { "type": "string" } },
          "required": ["city"]
        }
      }
    }
  ]
}
```

### ② 模型返回（注意 `arguments` 是转义后的 JSON 字符串）
```json
{
  "id": "chatcmpl-123",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": null,
        "tool_calls": [
          {
            "id": "call_abc1",
            "type": "function",
            "function": {
              "name": "get_weather",
              "arguments": "{\"city\":\"上海\"}"
            }
          }
        ]
      },
      "finish_reason": "tool_calls"
    }
  ]
}
```

### ③ 第 2 轮请求（将所需历史连同调用记录与 `role: "tool"` 一起发回）
```json
{
  "model": "gpt-4.1",
  "messages": [
    { "role": "system", "content": "你是一个简洁的助手。" },
    { "role": "user", "content": "帮我查一下上海天气" },
    {
      "role": "assistant",
      "content": null,
      "tool_calls": [{ "id": "call_abc1", "type": "function", "function": { "name": "get_weather", "arguments": "{\"city\":\"上海\"}" } }]
    },
    {
      "role": "tool",
      "tool_call_id": "call_abc1",
      "content": "{\"temp\":22,\"weather\":\"晴\"}"
    }
  ]
}
```

### ④ 流式 SSE 长什么样？（客户端需自行拼接参数碎片）
```text
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc1","function":{"name":"get_weather","arguments":""}}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"city\":"}}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"上海\"}"}}]}}]}
data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}
data: [DONE]
```

---

## 2. 能力边界：为什么 Agent 更适合 Responses？

| 维度 | Chat Completions 的边界 | Responses 的改进与限制 |
|---|---|---|
| 推理续接 | 可用推理模型；没有相同的 reasoning Item 回放接口 | 独立 reasoning Item 与不透明加密状态；不公开完整思维链 |
| 工具循环 | 客户端组织调用消息与结果配对 | 类型化动作与托管工具；自定义 function 仍由客户端执行 |
| 历史管理 | 客户端选择、压缩并发送所需历史；`store` 不等于自动续接 | 可引用历史响应或使用 Conversation，也可保持无状态 |
| 长上下文 | 应用自行设计修剪与摘要 | 原生压缩机制；仍需处理窗口上限和信息保留 |
| 流式健壮性 | 聚合 `delta`，检查 `finish_reason` | 类型事件更明确，但两者均需处理参数分片和不完整输出 |

不能把“JSON 字符串参数易截断”当成 Chat 独有缺陷：Responses 的函数参数同样是字符串，仍需在完整后解析。两者均支持结构化输出，具体取决于模型。[Function calling](https://developers.openai.com/api/docs/guides/function-calling) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Chat Completions 仍受支持，已有简单应用和多供应商适配层有保留价值；新建 OpenAI Agent 优先评估 [Responses](#/llm-protocols/openai-responses)。迁移的动机、收益与代价见 [两种 API 并排对比](#/llm-protocols/openai-comparison)。[官方迁移说明](https://developers.openai.com/api/docs/guides/migrate-to-responses)
