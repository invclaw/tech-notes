> [!FOCUS] 给每段通信找到负责的一方
> 一次「修复登录并跑测试」会跨过编辑器、Agent 进程、模型服务和执行环境。排查问题时先找出哪一段没有返回预期结果。

## 本地协议如何接入远程工作台？

```mermaid
flowchart TB
    U["浏览器 / 桌面客户端"] <-->|私有远程通道| G["工作台网关 · 用户与会话鉴权"]
    G <-->|会话路由| B["工作区内的 ACP 客户端"]
    B <-->|ACP v1 · stdio| A["编程 Agent 进程"]
    A <-->|模型 API| M["模型推理服务"]
    A <-->|MCP| T["工具服务 · 仓库和构建记录"]
    A --> X["本地进程 · 编辑与测试"]
    G --> P["可信宿主代理"]
    P --> S["创建和销毁隔离工作区"]
    S -.包含.-> B
    S -.包含.-> A
    S -.包含.-> X
```

这是一种部署方案。网关负责远程鉴权、重连和租户路由，工作区里的客户端驱动本地 Agent。图中网关与工作区的通道由产品实现。[ACP v1](#/agent-protocols/acp-and-a2a/acp) 定义了标准 stdio 传输，不能把任意 WebSocket 封装当作通用 ACP 服务。

## 一次调用，分别看四种证据

| 现象 | 去哪一层查 |
|---|---|
| 模型已经返回工具参数，界面还没有结果 | [模型 API](#/llm-protocols/openai-responses/tools-and-streaming) 的函数调用只是执行请求。[执行循环](#/agent-runtime/react)还要调用工具并把结果交回模型 |
| 工具完成，界面仍显示执行中 | 用 [MCP](#/agent-protocols/mcp-architecture/transport) 请求 ID 查工具结果，用 ACP 的 `toolCallId` 查 UI 更新。两者由 Agent 关联 |
| 用户点击允许，写入仍然失败 | 先查工作区文件权限、只读挂载和[沙箱策略](#/agent-sandbox/container-and-gvisor/dind)。界面同意不会改变内核权限 |
| 客户端断线，测试还在运行 | 分开管理网络连接、Agent 会话和执行租约。用终端退出码确认结束，按策略回收[一次性工作区](#/agent-sandbox/container-and-gvisor/ci) |

## 哪些状态需要保留？

绑定用户、工作区、会话与执行实例，分别记录请求 ID、工具调用 ID 和任务状态。重连先查询或恢复会话，避免重发已经执行的写操作。向另一个独立团队委派任务时，再考虑 [A2A](#/agent-protocols/acp-and-a2a/a2a) 的任务 ID 与产物。

[ACP 的信任模型](https://agentclientprotocol.com/protocol/v1/security)要求宿主自行限制 Agent 的进程权限。管理实例的套接字与平台凭据留在执行环境之外。未知代码按风险单独隔离。
