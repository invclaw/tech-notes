```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as MCP 服务端
    C->>S: tools/call
    alt 输入完整
        S-->>C: 返回工具结果
    else 缺少信息
        S-->>C: 请求补充输入
        C->>S: 带上补充信息再次提交
        S-->>C: 返回工具结果
    end
```

## 从 HTTP 到 JSON-RPC 字段

### 示例 A：`tools/call` + L7 路由镜像头 + `structuredContent`

```http
POST /mcp HTTP/1.1
Host: example.com
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: get_weather_data
```

```json
// Client -> Server
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "tools/call",
  "params": {
    "name": "get_weather_data",
    "arguments": { "location": "New York" },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}

// Server -> Client
{
  "jsonrpc": "2.0",
  "id": 5,
  "result": {
    "resultType": "complete",
    "content": [
      { "type": "text", "text": "{\"temperature\": 22.5, \"humidity\": 65}" }
    ],
    "structuredContent": { "temperature": 22.5, "humidity": 65 }
  }
}
```

### 示例 B：MRTR 人机交互 `elicitation/create` 往返

```json
// 1) Server -> Client: 返回 input_required + 签名保护的 requestState
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "resultType": "input_required",
    "inputRequests": {
      "github_login": {
        "method": "elicitation/create",
        "params": {
          "mode": "form",
          "message": "Please provide your GitHub username",
          "requestedSchema": {
            "type": "object",
            "properties": { "name": { "type": "string" } },
            "required": ["name"]
          }
        }
      }
    },
    "requestState": "eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0..."
  }
}

// 2) Client -> Server: 必须换新 id 重试，携带 inputResponses 与原样 requestState
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_weather",
    "arguments": { "location": "New York" },
    "inputResponses": {
      "github_login": { "action": "accept", "content": { "name": "octocat" } }
    },
    "requestState": "eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0...",
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": { "elicitation": { "form": {} } }
    }
  }
}
```
