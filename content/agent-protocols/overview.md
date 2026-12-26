> [!FOCUS] 这次要连接哪两端？
> [ACP](#/agent-protocols/acp-and-a2a/acp) 连接编辑器与编程 Agent，[MCP](#/agent-protocols/mcp-architecture) 让应用调用工具和读取资源，[A2A](#/agent-protocols/acp-and-a2a/a2a) 让独立 Agent 交换消息、委派任务。同一个产品可以同时使用三者。

![Agent 三层正交互操作协议全景：ACP 宿主层、MCP 工具数据层与 A2A 跨组织协作层](./assets/mcp-acp-a2a-landscape.svg)

---

## 1. 按交互对象选择协议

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

> [!WARNING] 关键概念消歧：此 ACP 非彼 ACP
> 开源社区曾出现两个同名缩写 **ACP**：
> 1. **Agent Client Protocol**（Zed 等编辑器生态主导，本专题主角）：用于 **IDE ↔ Coding Agent**，已被 [OpenCode](#/opencode/server-and-ecosystem) 与 [DeepSeek Harness](#/deepseek-harness/overview) 原生集成；
> 2. **Agent Communication Protocol**（IBM BeeAI 早期提出）：用于 Agent 间通信，**已于 2025 年 8 月归档并并入 Linux Foundation 下的 A2A**。

---

## 2. 排查一次接口报错，三者怎样协作？

假设开发者在编辑器中要求修复接口错误，代码仓库和运维平台由不同团队管理。下面省略能力协商和鉴权。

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

- **ACP 管好“人和 Coding Agent 的工作台体验”**：让任意编辑器只需对接一套协议，就能换插不同的 Coding Agent，获得原生 Diff 渲染、计划进度条、工作区注入和 HITL 审批弹窗；
- **MCP 管好“Agent 和确定性工具/数据的标准化插口”**：无论是本地 Coding Agent 还是远端运维 Agent，内部统一通过 MCP 连接数据库、Git、监控与知识库；
- **A2A 管好“跨组织、跨团队的自主协作边界”**：运维团队不需要把生产监控 API 密钥和内部排障 Prompt 交给你，只需发布一张 `AgentCard`，按任务单接收委派、交付脱敏后的 `Artifact` 诊断报告。

> [!NOTE] 本专题阅读导览
> - 深入 **MCP `2026-07-28` 无状态架构大重构、二代 Streamable HTTP 与 MRTR 反问机制** → 下一篇 [02 · MCP 架构演进：无状态与 MRTR](#/agent-protocols/mcp-architecture)；
> - 深入 **MCP Schema 膨胀治理、OAuth 2.1（CIMD 替代 DCR）与六大安全防线** → [03 · MCP 生产治理、OAuth 2.1 与安全防线](#/agent-protocols/mcp-governance-and-security)；
> - 看报文与执行路径，读 [SSE 和 Streamable HTTP](#/agent-protocols/mcp-architecture/transport)、[ACP 编程回合](#/agent-protocols/acp-and-a2a/acp)、[A2A 任务](#/agent-protocols/acp-and-a2a/a2a)和[宿主集成对照](#/agent-protocols/acp-and-a2a)。
> - 深入 **Agent 原生生成式 UI 协议及与 A2A / AG-UI / MCP Apps 的四层协同** → [A2UI：Agent 原生生成式 UI 协议](#/a2ui/overview)。
