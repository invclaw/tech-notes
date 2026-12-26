> [!FOCUS] 从调用方要跟踪的对象入手
> 编辑器要显示一次对话中的修改、审批和进度，使用 ACP。调用一个具名工具，使用 MCP。把目标委派给独立服务并跟踪它交付的任务，考虑 A2A。

![ACP 会话流式交互模型与 A2A v1.0 不可变 Task 状态机对照](./assets/acp-a2a-protocol-flows.svg)

## 一次编程回合和一个委派任务

| 观察点 | [ACP · 编程回合](#/agent-protocols/acp-and-a2a/acp) | [A2A · 独立任务](#/agent-protocols/acp-and-a2a/a2a) |
|---|---|---|
| 入口 | 编辑器先协商能力、建立会话 | 客户端读取 Agent Card，选择接口和技能 |
| 持续更新 | 同一会话内按 toolCallId 合并工具执行和 Diff | 通过任务 ID 查询或在支持时订阅状态与产物 |
| 等待人类 | Agent 反向请求许可，客户端作答 | 任务可进入等待输入或授权的状态 |
| 何时结束 | v1 的 prompt 返回 stopReason。v2 预览版另看状态通知 | 收到直接回复或跟踪 Task 到终态 |

[ACP 与 A2A 都可以和 MCP 配合](#/agent-protocols/overview)。一次修复里，编辑器发起 ACP 回合，编程 Agent 用 MCP 读仓库、向远端服务委派诊断，最终把 Diff 送回编辑器。内部并发运行子 Agent 不要求新增跨服务协议。

## 五种宿主集成方式

下表按站内已有项目分析归纳，用于比较设计选项。产品版本、适配器和默认配置可能变化。

| Agent 框架 | MCP 落地形态 | IDE / 宿主协议（ACP 或自研） | 多 Agent 协作与 A2A 状态 |
|---|---|---|---|
| **[OpenCode](#/opencode/server-and-ecosystem)** | 原生接入 MCP 并纳入统一通配符权限引擎（`allow`/`ask`/`deny`） | **原生实现 ACP 适配层**（支持 Zed 等编辑器直接挂载）+ 自有 HTTP/SSE Server | 通过 `@general` 子角色进程内协同，未引入重型 A2A |
| **[DeepSeek Harness](#/deepseek-harness/overview)** | 通过 Cordis 插件与能力接缝按需挂载 MCP（如 Playwright MCP） | **原生提供 `acp` Profile Bundle** 一键以 ACP Agent 形态接入宿主 | 内部靠 Event-Sourced Agent Teams 协作，外加 [零前缀污染带外扩展](#/deepseek-harness/wire-extensions) |
| **[Codex](#/codex/core-and-loop)** | 内置一等 MCP Client + `WorldState` 增量感知热插拔 + Plugin Host | 自研 **[App-Server JSON-RPC](#/codex/app-and-exec-server)**（与 ACP 定位高度对标，额外覆盖断线审批重放与 Exec-Server 远端执行） | 采用内部 `agent-roles` 与 `message-board` **MCP 桥接**（非 A2A） |
| **[OpenClaw](#/openclaw/security/policy-and-defense)** | MCP 与插件驻留 Gateway 宿主机，**沙箱会话跨界调用须过第二道白名单** | 单机单 **[Gateway 控制面](#/openclaw/overview)** 统一对接多渠道 IM 与桌面端 | 采用创建者归属的有界总控+专家路由（[Session 隔离](#/openclaw/sessions-and-agents)） |
| **[Pi](#/pi/extensions-and-isolation)** | 极简核心外置 **MCP + 全权 TS Extensions**（如经 MCP 挂载 GUI 自动化） | 以极简可嵌入 SDK + CLI/TUI 为主，按需经扩展桥接宿主 | 坚持极简底座，多 Agent 与持久化交由外部扩展按需组合 |
