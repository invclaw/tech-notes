> [!NOTE] 分析基准
> 本文基于 [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code)（v2.10.1，MIT 协议）官方开源仓库与中文文档整理。新版 Kimi Code 已从早期 Python 版 `kimi-cli` 全面重写为 TypeScript Monorepo，通过平台原生二进制（`install.sh`）或 `@moonshot-ai/kimi-code` 分发。

> [!FOCUS] 核心定位
> 如果说 [DeepSeek Harness](#/deepseek-harness/overview) 是「一切皆插件的 Cordis 总线」、[OpenCode](#/opencode/overview) 是「Effect-TS 门铃服务」，那么 **Kimi Code v2** 则是**「VS Code 风格四级 DI 内核 + 多形态前端共享 + 三层渐进式多 Agent（Subagent / Swarm / Tower）」**的工业级全栈 Coding Agent。

![Kimi Code v2 架构全景与三层多 Agent 协作](./assets/kimi-code-arch-swarm.svg)

---

## 1. 核心架构：四级 DI 作用域与多形态共享

Kimi Code v2 的核心引擎位于 `packages/agent-core-v2`，采用类 VS Code 的强类型依赖注入容器（`_base/di`：`InstantiationService` + `CascadeEngine` + `Fiber`），将生命周期严格拆成四级作用域：**`App → Project → Session → Agent`**。

- **一核六端复用**：同一内核同时驱动 **CLI/TUI**（`apps/kimi-code`）、**Web UI**（`kimi web`）、**Electron + Vue 桌面端**（`apps/desktop`，内置 Browser Agent）、**VS Code 扩展**（`apps/vscode`）、**[ACP Server](#/agent-protocols/acp-and-a2a)**（`kimi acp`），并附带独立的 **`apps/vis` 可视化追踪台**（可图形化回放 Wire 帧、`CompactionRibbon` 压缩时间轴与 `SubagentTree`）。
- **树形 Wire 日志与状态韧性**：`wire/` 模块管理事件溯源日志、脱水（`dehydrate`）、断线修复（`repair`）与轮次分叉（`forkTurnSlice`），配合 `fileHistory` + `conversationUndoParticipants` 实现对话与文件级撤销。

---

## 2. 六大独门工程特性

| 特性 | 入口 / 实现机制 | 核心解决的问题 |
|---|---|---|
| **`/btw [问题]` 旁路对话** | 从当前会话 fork 出旁路 subagent 回答临时提问 | 追问概念或核对细节时**既不打断也不污染主 Agent 当前轮次** |
| **`/goal` 长程目标模式** | 自动续跑多轮推进持久目标，含 `status`/`pause`/`resume`/`next manage` 队列管理器 | 非交互 `kimi -p "/goal ..."` 输出**确定性退出码**（`0` 完成、`3` 阻塞、`6` 暂停），天然适配 CI 与过夜自动化 |
| **远程环境（`--environment`）** | 通过 SSH 连接远端机器/容器上的 `kimi` 执行器 | 文件读写与 Bash 在远端跑，**CLI、模型请求、凭据与会话全留本机**，subagent 自动继承远程环境 |
| **远程控制（`kimi rc` / `/rc`）** | 通过 Kimi 中转服务生成二维码与访问链接（仅监听本机回环、禁无鉴权） | 手机或异地浏览器随时接管本机工作区（单账号约支持 3 台设备） |
| **动态工具加载与模型池** | `select_tools` 按 `<tools_added>` 通告动态挂载；`config.toml` 配 subagent 模型池别名 | 避免全量工具 Schema 撑爆上下文；允许主 Agent 按任务难度给子级挑专用/更便宜模型 |
| **多模态与会话级自治** | 原生支持粘贴图片与**视频**（`ReadMediaFile`）；`CronCreate/List/Delete`（单会话 ≤50）；`NotifyUser` 进展卡片；Beta 提示词预测 | 覆盖录屏排障、会话内定时巡检、长轮次无打断进度汇报等真实研发痛点 |

---

## 3. 权限策略链与扩展生态

- **三档权限 + 细粒度策略模块**：提供 `manual` / `auto`（Ask When Needed）/ `yolo` 三档，但底层拆分了十余条独立策略规则（只读 Bash 识别、Git 工作区内写放行、`.git` 控制路径保护、敏感文件拦截、危险命令强制询问、企业 `managed-policy` 管控），且 Plan 模式的退出审批永不被 `/yolo` 跳过。
- **分层自定义 Agent 发现**：按 **`--agent-file` > 项目（`.kimi-code/agents/`）> `extra_agent_dirs` > 用户（`~/.kimi-code/agents/`）> Plugin > 内置** 优先级加载 Markdown 定义（组织受管插件处于最高优先级）；覆盖内置 Agent 必须显式声明 `override: true`，并明确警示陌生仓库项目级 Agent 的信任风险。
- **全套开放生态**：原生支持 MCP（含 OAuth 登录 `/mcp-config`）、ACP Server、Hooks、Inline Skills 与插件体系。

> [!NOTE] 深入阅读
> 关于 Kimi Code 最核心的三层多 Agent 体系（普通 `Agent`、支持 128 并发与类 TCP 拥塞控制的 **`AgentSwarm`**，以及 Git Worktree 异步研发中控 **`/tower`**），详见下一章 → [02 · 三层多 Agent 体系：Subagent vs Swarm vs Tower](#/kimi-code/swarm-and-subagents)。
