> [!FOCUS] 先看委派是否需要跟踪
> 远端 Agent 可以直接回复 Message，也可以返回带 ID 的 Task。后者适合要等待、需要补充输入或会产出文件的工作。调用方不需要了解对方内部用了什么提示词和工具。

```mermaid
flowchart TD
    C["发现 Agent Card"] --> M["SendMessage"]
    M -->|直接答复| R["Message"]
    M -->|需要跟踪| T["Task · 处理或排队"]
    T -->|等待用户| I["input required 或 auth required"]
    I -->|继续同一任务| T
    T --> E["终态 · 成功、失败、取消或拒绝"]
    E -->|需要后续工作| N["同一上下文另建新任务"]
```

## v1.0 的协议对象
| 对象 | 如何使用 |
|---|---|
| `AgentCard` | 从 `/.well-known/agent-card.json` 等渠道发现服务。按 `supportedInterfaces` 选择 JSON-RPC、gRPC 或 HTTP+JSON，结合 `skills` 与 `securitySchemes` 确认能力和认证要求。可选签名可用于验证名片 |
| `Message` 与 `Part` | `SendMessage` 发送消息。每个 Part 可承载文本、原始字节、URL 或结构化数据。声明流式能力后还可用 `SendStreamingMessage` |
| `Task` | `GetTask` 查询进度，`ListTasks` 列表，`CancelTask` 请求取消。支持订阅的服务可用 `SubscribeToTask`。等待补充输入时继续原任务 |
| `Artifact` 与 `contextId` | Artifact 存放交付物。终态 Task 不能重开。相关后续工作可沿用上下文，用 `referenceTaskIds` 关联旧任务 |

## 从 Agent Card 到 SendMessage

读取 `GET /.well-known/agent-card.json`，示例服务优先使用 JSON-RPC。

```json
{
  "name": "Weather Agent",
  "description": "Looks up the weather.",
  "version": "1.0.0",
  "supportedInterfaces": [
    {"url": "https://weather.example.com/a2a/rpc", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"},
    {"url": "https://weather.example.com/a2a/rest", "protocolBinding": "HTTP+JSON", "protocolVersion": "1.0"}
  ],
  "capabilities": {"streaming": true, "pushNotifications": false},
  "defaultInputModes": ["text/plain"],
  "defaultOutputModes": ["text/plain"],
  "skills": [{"id": "weather", "name": "Weather", "description": "Get the weather.", "tags": ["weather"]}]
}
```

向 `/a2a/rpc` 发 POST，设置 `A2A-Version: 1.0` 与 `Content-Type: application/json`。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "msg-001",
      "role": "ROLE_USER",
      "parts": [{"text": "What is the weather today?"}]
    }
  }
}
```

下面的响应返回已完成的 Task 和天气报告。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "task": {
      "id": "task-001",
      "contextId": "ctx-001",
      "status": {"state": "TASK_STATE_COMPLETED", "timestamp": "2026-11-24T03:00:00.000Z"},
      "artifacts": [{"artifactId": "art-001", "name": "Weather Report", "parts": [{"text": "Sunny, 24°C"}]}]
    }
  }
}
```

比较 [ACP 编辑器回合](#/agent-protocols/acp-and-a2a/acp)、[MCP 工具调用](#/agent-protocols/mcp-architecture)和 [A2A 官方规范](https://a2a-protocol.org/latest/specification/)。
