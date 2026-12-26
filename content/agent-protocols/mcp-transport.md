## 端点数量与请求方向

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as MCP 服务端
    Note over C,S: 旧版 HTTP + SSE
    C->>S: GET /sse 建立接收流
    S-->>C: endpoint 事件给出发送地址
    C->>S: POST /messages 调用工具 7
    S-->>C: POST 已受理
    S-->>C: 原 GET 流返回请求 7 的结果
    Note over C,S: Streamable HTTP
    C->>S: POST /mcp 调用工具 8
    alt 直接返回
        S-->>C: application/json 一次返回
    else 流式返回
        S-->>C: text/event-stream 进度通知
        S-->>C: 同一响应流返回请求 8 的结果
    end
```

`/sse`、`/messages` 和 `/mcp` 都是示例路径。旧客户端应读取 `endpoint` 事件给出的 URI。这里数的是协议端点，不能据此推断 TCP 连接数、请求次数或工具数量。即便每次都 POST 到同一路径，仍能用 `method` 区分操作，用 `params.name` 区分工具。

客户端通过 `Accept` 声明支持的响应类型，并依据响应的 `Content-Type` 选择解析方式。POST 请求返回的事件流可使用流式 HTTP 客户端读取。浏览器原生 `EventSource` 只发送 GET。

旧版服务端通过 GET 响应流的 `endpoint` 事件通知客户端 POST 目标地址。示例中的查询参数名由服务端定义。

```text
event: endpoint
data: /messages?session_id=s1

```

## 协议版本与会话语义

| 版本 | 发送请求 | 接收结果与长期通知 |
|---|---|---|
| [2024-11-05](https://modelcontextprotocol.io/specification/2024-11-05/basic/transports) | 按服务端给出的地址 POST | 先建立的 GET SSE 流负责下行。需要把结果路由到正确的接收流 |
| [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) | 单一 MCP 端点，每条消息单独 POST | POST 返回 JSON 或 SSE。独立 GET SSE、会话 ID 和事件恢复均可选。Streamable HTTP 从 2025-03-26 引入 |
| [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) | 单端点 POST，版本与能力随请求携带 | 移除协议级会话与独立 GET 流。长期订阅用 `subscriptions/listen` 请求的响应流。关闭请求流会发出取消信号 |

排查 2025 版时，GET 收到 `405` 可能仅表示没有独立的下行流。若初始化响应分配了 `Mcp-Session-Id`，后续请求需带上它。若服务端还提供事件 ID，可以在恢复时用 `Last-Event-ID` 标出已收到的位置。会话标识和事件位置各有用途。

## JSON-RPC 方法与工具标识

在已提供 `get_build` 的测试服务上设置 `MCP_URL`。下面按 2026-07-28 发出一个请求，工具名和参数须与目标服务匹配。`-N` 关闭 curl 输出缓冲。

```bash
curl -N "$MCP_URL" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' \
  -H 'Mcp-Method: tools/call' \
  -H 'Mcp-Name: get_build' \
  --data '{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"get_build","arguments":{"buildId":"b1"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

若返回 SSE，事件之间以空行分隔。最后一条响应可像下面这样，`id` 与请求一致。

```text
data: {"jsonrpc":"2.0","id":8,"result":{"resultType":"complete","content":[{"type":"text","text":"构建成功"}]}}

```

## 负载均衡与状态依赖

旧版接收流在节点 A，工具请求却可能发到节点 B。需要粘性路由或跨节点回传。结果随 POST 返回后，该节点可直接写响应。长订阅仍占用连接，网关要检查流式缓冲和空闲超时。业务本身的状态、幂等和持久化也仍需设计。

对照 [MCP 生命周期与 MRTR](#/agent-protocols/mcp-architecture)、[ACP 的 stdio 通知](#/agent-protocols/acp-and-a2a/acp)与[模型 API 的流式工具参数](#/llm-protocols/openai-responses/tools-and-streaming)。
