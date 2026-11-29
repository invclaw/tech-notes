> [!FOCUS] 同一天气查询，两种 API 怎么跑？
> **自定义函数的执行权仍在客户端。** Responses 改进了动作表达与状态续接；将工具写进 `tools` 并不意味着 OpenAI 会替你执行本地 Python 函数。概念与迁移取舍见 [OpenAI 两代 API 总览](#/llm-protocols/openai-responses)。

```mermaid
sequenceDiagram
    participant C as 客户端
    participant Chat as Chat Completions
    participant R as Responses
    C->>Chat: messages + 嵌套 function 定义
    Chat-->>C: assistant.tool_calls + finish_reason=tool_calls
    Note over C: 执行 get_weather
    C->>Chat: 所需历史 + assistant 调用 + role=tool 结果
    Chat-->>C: choices[0].message
    C->>R: input + 扁平 function 定义
    R-->>C: output[] 中的 function_call
    Note over C: 执行同一个 get_weather
    C->>R: previous_response_id + function_call_output
    R-->>C: output[] 中的 message
```

## 1. Responses 的对象层次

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

## 2. 四处核心映射

| 位置 | Chat Completions | Responses |
|---|---|---|
| 声明工具 | `tools[].function.name / parameters` | `tools[].name / parameters` |
| 读取调用 | `choices[0].message.tool_calls[]` | 遍历 `output`，筛选 `type == "function_call"` |
| 配对结果 | `tool_call_id = tool_call.id` | `call_id = item.call_id`，不是 `item.id` |
| 回传历史 | 先保留 assistant 调用消息，再加 tool 消息 | 引用前一响应，或完整回放所需 Items |

两者的 `arguments` 都是 JSON 字符串。严格 Schema 约束不能代替业务校验；参数流尚未完成时不要执行函数。[Function calling](https://developers.openai.com/api/docs/guides/function-calling)

## 3. 可运行的同场景对照

以下单个脚本依次跑两种 API，使用相同模型、Schema 和**固定演示天气数据**。需安装 `openai`、配置 `OPENAI_API_KEY`；运行会产生两组 API 请求。

```python
import json
from openai import OpenAI

client = OpenAI()
model = "gpt-4.1"  # 选择同时支持两端点与函数调用的模型
schema = {
    "type": "object",
    "properties": {"city": {"type": "string"}},
    "required": ["city"],
    "additionalProperties": False,
}
function = {
    "name": "get_weather", "description": "查询城市天气",
    "strict": True, "parameters": schema,
}

def execute(name, arguments):
    if name != "get_weather":
        raise ValueError("未知工具")
    city = json.loads(arguments)["city"]
    if city != "上海":
        raise ValueError("演示只支持上海")
    return json.dumps({"city": city, "temp_c": 22, "demo": True},
                      ensure_ascii=False)

# Chat Completions：由应用保存消息历史
messages = [{"role": "user", "content": "调用工具查询上海天气"}]
chat_tools = [{"type": "function", "function": function}]
for _ in range(5):
    result = client.chat.completions.create(
        model=model, messages=messages, tools=chat_tools,
    )
    choice = result.choices[0]
    if choice.finish_reason not in ("stop", "tool_calls"):
        raise RuntimeError(f"响应未正常完成: {choice.finish_reason}")
    message = choice.message
    messages.append(message.model_dump(exclude_none=True))
    if not message.tool_calls:
        print("Chat:", message.content)
        break
    for call in message.tool_calls:
        messages.append({
            "role": "tool", "tool_call_id": call.id,
            "content": execute(call.function.name, call.function.arguments),
        })
else:
    raise RuntimeError("Chat 工具轮次超限")

# Responses：服务端续接，应用只发送新增结果
pending = "调用工具查询上海天气"
previous = None
response_tools = [{"type": "function", **function}]
for _ in range(5):
    kwargs = {"previous_response_id": previous} if previous else {}
    result = client.responses.create(
        model=model, input=pending, tools=response_tools,
        store=True, **kwargs,
    )
    if result.status != "completed":
        raise RuntimeError(f"响应未正常完成: {result.status}")
    calls = [item for item in result.output if item.type == "function_call"]
    if not calls:
        print("Responses:", result.output_text)
        break
    pending = [{
        "type": "function_call_output", "call_id": call.call_id,
        "output": execute(call.name, call.arguments),
    } for call in calls]
    previous = result.id
else:
    raise RuntimeError("Responses 工具轮次超限")
```

示例覆盖自定义 function 的基本循环，生产中还需处理拒绝、网络错误与执行权限；若使用推理模型和无状态模式，改按 [Items 回放](#/llm-protocols/openai-responses/state-and-compaction) 保留推理上下文。[函数调用官方示例](https://developers.openai.com/api/docs/guides/function-calling)

## 4. 托管工具为什么能减少应用编排？

| 工具类型 | 谁执行 | 应用负责什么 |
|---|---|---|
| 自定义 `function` | 你的程序 | 校验参数、授权、执行、回传 `function_call_output` |
| 托管 `web_search` / `file_search` / `code_interpreter` | 平台管理执行流程 | 配置工具与资源、处理状态、引用和输出 |
| 远程 MCP | MCP 服务实际执行，平台协调调用 | 配置连接，处理所需审批与权限 |

Responses 将这些动作放进统一 `output[]`，托管工具可在一次响应中多次运行；业务函数仍需跨请求循环。Computer Use 等工具也有各自执行边界，不能仅因出现在 `tools` 就推定全托管。[工具总览](https://developers.openai.com/api/docs/guides/tools) · [MCP 协议边界](#/agent-protocols/mcp-architecture)

## 5. SSE 从碎片转向带类型的事件

| 阶段 | Chat Completions | Responses |
|---|---|---|
| 输出文本 | `choices[].delta.content` | `response.output_text.delta` |
| 工具参数增量 | `delta.tool_calls[].function.arguments` | `response.function_call_arguments.delta` |
| 某项生成完成 | 根据索引聚合，结合最终结束原因 | `response.output_item.done` 等项级事件 |
| 响应终态 | `finish_reason` + `[DONE]` | `response.completed` / `response.failed` / `response.incomplete` |

**语义更明确，但参数仍有分片、不完整输出仍需处理。** 推荐按 `item_id` / `output_index` 聚合相应事件，并在完整参数到齐后解析；不能将收到第一段 JSON 当成调用就绪。[Streaming 官方指南](https://developers.openai.com/api/docs/guides/streaming-responses)

**`response.completed` 只表示本次响应完成，不保证用户任务结束。** 自定义函数调用完成生成后，仍需应用执行工具并创建下一次响应；托管工具则可能在同一次请求内执行。[工具指南](https://developers.openai.com/api/docs/guides/tools)

公开 API 参考没有通用 `end_turn:false` 字段。支持的模型可用 assistant 消息 `phase:"commentary"` / `"final_answer"` 区分进度与最终回答；手动回放时应保留原值。不要把某个 Harness 的扩展信号当成所有 Responses 接口的保证。[phase 说明](https://developers.openai.com/api/docs/guides/reasoning#phase-parameter)

*核对日期：2026-11-29；示例为可运行参考，本次文档维护不发起付费模型调用。*
