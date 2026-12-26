```mermaid
flowchart TD
    A["先确认任务属于哪个会话"] --> B["选择本机或远程执行位置"] --> C["检查当前身份与工具权限"] --> D["观察任务状态和结果"]
```

## 不同任务入口改变什么

| 特性 | 入口 / 实现机制 | 核心解决的问题 |
|---|---|---|
| **`/btw [问题]` 旁路对话** | 从当前会话 fork 出旁路 subagent 回答临时提问 | 追问概念或核对细节时**既不打断也不污染主 Agent 当前轮次** |
| **`/goal` 长程目标模式** | 自动续跑多轮推进持久目标，含 `status`/`pause`/`resume`/`next manage` 队列管理器 | 非交互 `kimi -p "/goal ..."` 输出**确定性退出码**（`0` 完成、`3` 阻塞、`6` 暂停），天然适配 CI 与过夜自动化 |
| **远程环境（`--environment`）** | 通过 SSH 连接远端机器/容器上的 `kimi` 执行器 | 文件读写与 Bash 在远端跑，**CLI、模型请求、凭据与会话全留本机**，subagent 自动继承远程环境 |
| **远程控制（`kimi rc` / `/rc`）** | 通过 Kimi 中转服务生成二维码与访问链接（仅监听本机回环、禁无鉴权） | 手机或异地浏览器随时接管本机工作区（单账号约支持 3 台设备） |
| **动态工具加载与模型池** | `select_tools` 按 `<tools_added>` 通告动态挂载；`config.toml` 配 subagent 模型池别名 | 避免全量工具 Schema 撑爆上下文；允许主 Agent 按任务难度给子级挑专用/更便宜模型 |
| **多模态与会话级自治** | 原生支持粘贴图片与**视频**（`ReadMediaFile`）；`CronCreate/List/Delete`（单会话 ≤50）；`NotifyUser` 进展卡片；Beta 提示词预测 | 覆盖录屏排障、会话内定时巡检、长轮次无打断进度汇报等真实研发痛点 |

## 权限链约束哪些扩展

- **三档权限 + 细粒度策略模块**：提供 `manual` / `auto`（Ask When Needed）/ `yolo` 三档，但底层拆分了十余条独立策略规则（只读 Bash 识别、Git 工作区内写放行、`.git` 控制路径保护、敏感文件拦截、危险命令强制询问、企业 `managed-policy` 管控），且 Plan 模式的退出审批永不被 `/yolo` 跳过。
- **分层自定义 Agent 发现**：按 **`--agent-file` > 项目（`.kimi-code/agents/`）> `extra_agent_dirs` > 用户（`~/.kimi-code/agents/`）> Plugin > 内置** 优先级加载 Markdown 定义（组织受管插件处于最高优先级）；覆盖内置 Agent 必须显式声明 `override: true`，并明确警示陌生仓库项目级 Agent 的信任风险。
- **全套开放生态**：原生支持 MCP（含 OAuth 登录 `/mcp-config`）、ACP Server、Hooks、Inline Skills 与插件体系。
