```mermaid
flowchart TD
    A["模型返回查询参数"] --> B["应用读取固定示例数据"] --> C["按调用 ID 交回结果"] --> D["读取模型的最终回答"]
```

## 对照运行前先检查依赖与计费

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
