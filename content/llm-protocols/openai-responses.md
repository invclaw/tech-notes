> [!FOCUS] 定位
> **Responses 是统一表达输入、推理、工具动作和输出的 API。** 关键变化是把消息扩展为类型化 Item，并为工具工作流、状态续接和长上下文提供原生接口。先看 [Responses 与 Chat Completions 并排对比](#/llm-protocols/openai-comparison)，再按下方子页深入。

![从消息补全到类型化工作流](./assets/openai-api-evolution.svg)

## 1. 一个响应里究竟有什么？

以下是**字段结构示意**，省略无关字段；并非每次请求都会产生所有类型。

```json
{
  "id": "resp_example",
  "status": "completed",
  "output": [
    {"type": "reasoning", "id": "rs_example", "summary": []},
    {"type": "function_call", "id": "fc_example", "call_id": "call_weather",
     "name": "get_weather", "arguments": "{\"city\":\"上海\"}"},
    {"type": "message", "id": "msg_example", "role": "assistant",
     "status": "completed", "content": [
       {"type": "output_text", "text": "正在查询天气。", "annotations": []}
     ]}
  ]
}
```

| 层级 | 负责表达 | 集成时关注 |
|---|---|---|
| Response | 这次生成的整体状态 | `id`、`status`、错误与 `incomplete_details` |
| Item | 一条消息、一次调用或一段推理状态 | `type` 分发；保留关联 ID 与顺序 |
| message 的 content | 文本等内容块 | 提取所需类型，不能假设 `output[0]` 是文本 |

`output_text` 是 SDK 汇总文本的便利接口；需要执行工具或回放历史时，要处理 `output` Items。[API 参考](https://developers.openai.com/api/reference/resources/responses/methods/create)

## 2. 最小可运行请求

安装 `openai` 并配置 `OPENAI_API_KEY`；示例用 `gpt-4.1` 展示两个端点共有的基础能力，实际选型需核对模型支持。

```python
from openai import OpenAI

client = OpenAI()
response = client.responses.create(
    model="gpt-4.1",
    instructions="用一句中文回答。",
    input="为什么工具调用需要 call_id？",
    store=False,
)
print(response.output_text)
```

同样的文本生成在 Chat Completions 中通过 `messages` 输入、`choices[0].message.content` 读取。Responses 的主要价值会在多工具、多轮任务中体现。[迁移指南](https://developers.openai.com/api/docs/guides/migrate-to-responses)

## 3. 请求生命周期与任务生命周期不同

```mermaid
flowchart LR
    A["创建 Response"] --> B["生成 Items"]
    B --> C{"本次响应结果"}
    C --> D["completed：检查输出动作"]
    C --> E["failed / incomplete：处理原因"]
    D --> F["function_call：客户端执行并回传"]
    D --> G["回答 / 进度消息：结合 phase 与应用状态判断"]
    F --> A
```

**`response.completed` 只表示本次响应完成，不保证用户任务结束。** 自定义函数调用完成生成后，仍需应用执行工具并创建下一次响应；托管工具则可能在同一次请求内执行。[工具指南](https://developers.openai.com/api/docs/guides/tools)

公开 API 参考没有通用 `end_turn:false` 字段。支持的模型可用 assistant 消息 `phase:"commentary"` / `"final_answer"` 区分进度与最终回答；手动回放时应保留原值。不要把某个 Harness 的扩展信号当成所有 Responses 接口的保证。[phase 说明](https://developers.openai.com/api/docs/guides/reasoning#phase-parameter)

## 4. 按问题继续深入

| 你关心的问题 | 对应章节 |
|---|---|
| 为什么值得升级、迁移有什么代价？ | [Chat Completions ↔ Responses 对比](#/llm-protocols/openai-comparison) |
| 同一工具请求改哪些字段，SSE 如何消费？ | [工具循环与语义流式](#/llm-protocols/openai-responses/tools-and-streaming) |
| 历史在哪里、怎么计费、如何压缩？ | [状态管理、推理续接与压缩](#/llm-protocols/openai-responses/state-and-compaction) |
| 如何落到实际 Agent？ | [Codex 核心循环](#/codex/core-and-loop) 与 [远端压缩](#/codex/core/compaction) |

*核对日期：2026-11-29；模型与工具可用性以官方文档为准。*
