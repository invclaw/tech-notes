> [!FOCUS] 先区分三件事
> **状态续接管“历史在哪里”，Prompt Cache 管“重复前缀是否重算”，Compaction 管“有效上下文有多大”。** 三者可以配合，却不能互相替代。返回 [Responses 总览](#/llm-protocols/openai-responses) · [两种 API 对比](#/llm-protocols/openai-comparison)。

```mermaid
flowchart TD
    A["新输入 + 所需历史"] --> B{"历史由谁提供？"}
    B --> C["客户端：重放 input / output Items"]
    B --> D["服务端：previous_response_id 或 conversation"]
    C --> E["构成当前有效上下文"]
    D --> E
    E --> F["压缩：缩小后续上下文"]
    E --> G["缓存：复用相同前缀计算"]
    F --> H["有限窗口内继续任务"]
    G --> I["命中时降低重复计算成本"]
```

## 1. 三种状态管理方式

| 方式 | 下轮提交 | 适合什么 | 边界 |
|---|---|---|---|
| 手动回放 | 原输入 + 所需原样输出 Items + 新输入 | 自主管理存储、裁剪、无状态请求 | 不能只保留文本，丢掉推理、调用关联或 phase |
| `previous_response_id` | 前次响应 ID + 新消息 / 工具结果 | 简单连续对话或工具链 | 需要前次响应可用；引用不代表无限上下文 |
| Conversations | `conversation` ID + 新输入 | 跨请求维护持久会话对象 | 不与 `previous_response_id` 同用；需管理会话生命周期 |

顶层 `instructions` 不会随 `previous_response_id` 自动继承；要持续生效就在后续请求重传，或将常驻规则放入初始 `developer` 消息。示例中的顶层 `tools` 也按需重传。[会话状态指南](https://developers.openai.com/api/docs/guides/conversation-state) · [请求字段参考](https://developers.openai.com/api/reference/resources/responses/methods/create)

## 2. 加密推理：续接状态，不是开放完整思维链

`reasoning` Item 是模型继续推理所需的结构；`summary` 是可读摘要，`encrypted_content` 则是不透明状态。支持的推理模型可以在无状态请求间回传它；不要自行改写、解密或以摘要替代。

```python
from openai import OpenAI

client = OpenAI()
history = [{"role": "user", "content": "设计一个带重试的任务队列。"}]
first = client.responses.create(
    model="gpt-5.4", store=False, input=history,
    include=["reasoning.encrypted_content"],
)
# 保留全部原始 Item，包括 reasoning、message 的 phase 等字段
history.extend(item.model_dump(exclude_none=True) for item in first.output)
history.append({"role": "user", "content": "再考虑如何避免重复执行。"})
second = client.responses.create(
    model="gpt-5.4", store=False, input=history,
    include=["reasoning.encrypted_content"],
)
print(second.output_text)
```

当前文档说明，`store:false` 或 ZDR 无状态模式已默认返回加密推理；显式 `include` 仍被接受，可兼容既有集成。具体跨轮推理使用范围依模型和 reasoning 配置而定，不能承诺“无损无限记忆”。[Reasoning 指南](https://developers.openai.com/api/docs/guides/reasoning#preserve-reasoning-without-stored-responses)

## 3. 压缩：将历史转成更小的可续接窗口

| 路线 | 触发方式 | 后续怎样用 |
|---|---|---|
| 请求内自动压缩 | `context_management: [{type:"compaction", compact_threshold: ...}]` | 服务端在阈值触发时输出 compaction Item；按选择的链式模式继续 |
| 独立压缩端点 | `POST /v1/responses/compact` | 返回新的规范上下文窗口，整体作为下一请求输入 |

独立端点的最小示例（接续上面的 `history`）：

```python
compacted = client.responses.compact(model="gpt-5.4", input=history)
next_response = client.responses.create(
    model="gpt-5.4", store=False,
    input=[*compacted.output,
           {"role": "user", "content": "补充任务取消的语义。"}],
)
print(next_response.output_text)
```

独立端点输入必须仍在模型上下文窗口内；返回值可能同时包含保留消息和加密 compaction Item，**应整体使用，不自行猜测保留窗口或只抽取加密项**。自动压缩则按官方文档的链式模式处理；两种返回处理规则不要混用。[Compaction 官方指南](https://developers.openai.com/api/docs/guides/compaction)

[Codex 远端压缩](#/codex/core/compaction) 在协议之上增加了调度和上下文重建；后台预压缩属于 Harness 实现，并非每次调用压缩端点天然具备的能力。另见 [OpenClaw 的客户端修剪与摘要](#/openclaw/agent-loop/compaction)。

## 4. 计费、缓存与存储边界

| 常见误解 | 正确理解 |
|---|---|
| “只传 response ID，就只付新消息的钱” | 链中历史输入仍计入输入 token；引用首先减少传输与状态管理代码 |
| “服务端保存历史就保证命中缓存” | 仍取决于相同前缀、模型与缓存策略；缓存是计算复用 |
| “压缩就是永久记忆” | 压缩面向当前任务续接；关键长期事实仍需应用单独存储 |
| “`store:false` 就是已开通 ZDR” | 它关闭响应对象存储；组织数据保留政策和 ZDR 是另一层约束 |

响应对象默认保存 30 天，可用 `store:false` 关闭；Conversation 的 Items 不适用该 30 天 TTL，应按业务需要管理。[Conversation state](https://developers.openai.com/api/docs/guides/conversation-state) · [数据控制](https://developers.openai.com/api/docs/guides/your-data)

缓存是否省钱要看实际命中和模型定价；重复前缀缓存与底层 KV Cache 的关系见 [推理引擎缓存原理](#/inference-engines/kv-cache-and-prefix)。[Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

*核对日期：2026-11-29；示例不代表所有兼容服务、模型版本均支持相同字段。*
