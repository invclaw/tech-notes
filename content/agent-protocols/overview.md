![Agent 三层正交互操作协议全景：ACP 宿主层、MCP 工具数据层与 A2A 跨组织协作层](./assets/mcp-acp-a2a-landscape.svg)

## 通信角色与协议职责

下表对照 [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/)、[ACP v1](https://agentclientprotocol.com/protocol/v1/overview) 和 [A2A v1](https://a2a-protocol.org/latest/specification/)。实现时先确认对端版本与能力。

| 对比维度 | **MCP**（Model Context Protocol） | **ACP**（Agent Client Protocol） | **A2A**（Agent2Agent Protocol） |
|---|---|---|---|
| **连接方向与拓扑** | **纵向（Vertical）**：Agent / Host ↔ Tool / Data Source / Prompt | **人机宿主层（Client ↔ Agent）**：Editor / IDE / UI ↔ Coding Agent | **横向（Horizontal）**：Agent ↔ 独立远端 Agent（跨组织/跨框架） |
| **类比对象** | AI 世界的 **USB-C 外设总线** | AI Coding Agent 领域的 **LSP** | 跨组织分布式系统的 **异步 RPC / 委派总线** |
| **核心抽象原语** | `Tools`（函数调用）、`Resources`（只读数据）、`Prompts`、`Elicitation` | `Session` + 交互 `Prompt Turn` + `session/update`（Diff/Plan）与独立审批 RPC | `AgentCard`（发现）+ 终态不可变 `Task` 状态机 + `Message`/`Part` + `Artifact` |
| **透明度与信任模型** | 按 Schema 交换参数和结果。宿主控制发送哪些上下文 | **高信任、强协同**：Client 实时渲染消息、Diff 与工具状态并介入 HITL 审批 | 通过消息和产物交付。调用方无需知道对方如何编排工具 |
| **协议绑定与传输** | JSON-RPC 2.0（`stdio` + 二代纯 POST **Streamable HTTP**） | JSON-RPC 2.0（标准 `stdio` NDJSON；HTTP/2 Streamable HTTP + WS 处于 RFD） | `a2a.proto` 唯一规范源：**JSON-RPC 2.0**、**gRPC**、**HTTP+JSON REST** 三绑定 + SSE / Webhook |
| **发现与协商机制** | `2026-07-28` 无状态 `server/discover` + 每请求 `_meta` 自带版本/能力 | `initialize` 协商整型 `protocolVersion` 与双向 `capabilities` | 预连接发现 `GET /.well-known/agent-card.json`（支持 JWS 签名）+ `A2A-Version` 头 |
| **长时任务与恢复** | 核心以单次调用为主；长时异步任务已移至官方扩展 `io.modelcontextprotocol/tasks` | 可选会话恢复（`load` 回放、`resume` 不回放）与实时取消 `session/cancel` | **Async-First**：原生 `INPUT_REQUIRED` / `AUTH_REQUIRED` 中断态、Webhook 推送与 `SubscribeToTask` 断线重订 |

> [!NOTE] ACP 名称与适用范围

> 1. **Agent Client Protocol** 连接编辑器和编程 Agent。[OpenCode](#/opencode/server-and-ecosystem) 与 [DeepSeek Harness](#/deepseek-harness/overview) 均提供相应实现。
> 2. **Agent Communication Protocol**（IBM BeeAI 早期提出）：用于 Agent 间通信，**已于 2025 年 8 月归档并并入 Linux Foundation 下的 A2A**。

## 跨协议调用时序

协议组合示例涵盖编辑器请求、代码仓库访问和远端诊断。时序图省略能力协商与鉴权消息。

```mermaid
sequenceDiagram
    participant IDE as 编辑器 / 宿主 UI (Zed / IDE)
    participant Coder as 本地 Coding Agent (ACP Agent)
    participant GitMCP as 内部 Git / DB MCP Server
    participant OpsA2A as 远端跨部门运维 Agent (A2A v1.0)
    participant MonMCP as 监控平台 MCP Server

    IDE->>Coder: [ACP] session/new(cwd, mcpServers=[GitMCP])
    IDE->>Coder: [ACP] session/prompt("排查支付接口 500 并修复")
    Coder->>GitMCP: [MCP] tools/call("query_recent_commits")
    GitMCP-->>Coder: [MCP] structuredContent（提交记录）
    Coder->>OpsA2A: [A2A] SendMessage（委派查生产日志，不知其内部实现）
    OpsA2A->>MonMCP: [MCP] tools/call("search_prod_traces")
    MonMCP-->>OpsA2A: [MCP] 报错堆栈
    OpsA2A-->>Coder: [A2A] Task COMPLETED + Artifact（根因报告）
    Coder->>IDE: [ACP] session/request_permission（申请改代码跑单测）
    IDE-->>Coder: [ACP] outcome: selected(allow_once)
    Coder->>IDE: [ACP] session/update(tool_call_update · 内嵌 Diff 视图)
    Coder-->>IDE: [ACP v1] prompt 响应 end_turn
```

- [ACP](#/agent-protocols/acp-and-a2a/acp) 承载编辑器会话、Diff 更新、计划进度和权限请求。
- [MCP](#/agent-protocols/mcp-architecture) 提供工具与资源访问接口，调用方可以是本地或远程 Agent。
- [A2A](#/agent-protocols/acp-and-a2a/a2a) 通过 `AgentCard` 公布能力，以任务和产物表达跨服务委派与交付。
