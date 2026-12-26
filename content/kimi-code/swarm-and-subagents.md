```mermaid
flowchart TD
    A["列出可独立完成的子任务"] --> B["判断是否需要长期保持工作区"] --> C["确定调度方式与并发上限"] --> D["按任务核对结果"]
```

## 单个子任务、批量调度与工作区

在底层，`AgentSwarm` 启动的每一个成员**本质上仍是一个 Subagent**（共用同一套 `ISessionSubagentService` 生命周期），但在调用契约、门控约束与调度机制上刻意划出了 7 条清晰分界：

| 对比维度 | **Subagent（`Agent` 工具）** | **Swarm（`AgentSwarm` 工具）** | **Tower（`/tower` · 实验）** |
|---|---|---|---|
| **任务形状** | 单个或少量**异构**任务（各自手写独立 `prompt`） | 大批量**同构 Map-Reduce**（1 份 `{{item}}` 模板 × 2～128 项） | 复杂软件工程拆分为多个有依赖/需互审的 `mission` |
| **谁能开启** | 默认可用（按需授权/审批） | **强用户门控**：仅用户 `/swarm` 或 `KIMI_CODE_SWARM=1` 可开 | 需显式启用实验开关并运行 `/tower on` |
| **同轮调用规则** | 可同轮并发调多个 `Agent`，也可与 `Read`/`Bash` 混用 | **强制独占本轮回复**（`tool.batch-starting` 拦截混调或双调） | 主 Agent 转为长期异步协调中控 |
| **同步 / 后台** | 同时支持前台同步 & `run_in_background=true` 异步 | **始终前台等待整批收敛**，返回 `<agent_swarm_result>` XML | 后台异步推进，经 `.tower/comms/` 收件箱持续交互 |
| **并发与限流** | 直接拉起，无批量防惊群调度 | 专属 **`AgentRunBatch` 类 TCP 拥塞控制**（防惊群 + 429 退避缩容） | 按 mission 依赖与并发限制调度 |
| **代码隔离与审核** | 共享当前工作区 | 共享当前工作区（适合只读审查/独立文件任务） | **每 mission 独立 Git Branch + Worktree + 独立只读 Reviewer 门禁合并** |
| **失败续跑** | 传 `resume: "<agent_id>"` 单个续跑 | 传 `resume_agent_ids` **整批续跑**，可与新 `items` 混合编排 | 随时传话调整方向或单独中止/重建 mission |

## 后台任务与 Tower 如何收尾

### 普通 `Agent` 与后台任务工具组
- **防白干的局部保留**：前台或后台运行的 `Agent` 如果被 `TaskStop` 停止、超时或失败，父 Agent 依然会收到它在结束前已写出的文本（标记 `[partial output]`）以及其 `agent_id`，可直接凭 `resume` 原地接着做；
- **配套工具组**：`TaskList`、`TaskOutput`（非阻塞快照：最多 32KB 预览 + 完整落盘路径 `output_path`）、`TaskStop`，以及实验性 **`WaitFor`**（上限 90 秒，支持等待期间按 `Enter` / `Ctrl-S` 注入新用户输入提前唤醒，且已由 `WaitFor` 汇报的任务不再重复推送自动完成通知）。

### Tower 模式（`/tower`）工作流
当任务需要多人并行改代码且互不踩文件时，开启 `/tower on`：
1. 主 Agent 变身 Tower，初始化 `.tower/` 并把目标拆分为独立 `mission`；
2. 每个 build mission 自动创建专属本地 **Git Branch + Worktree**，worker 在独立工作树内以 `Never Ask` 自动开发提交；
3. 开发完成后，Tower 派发**独立只读 Reviewer** 审查对应分支，只有通过检查的分支才会合并回本地 `base branch`；
4. 运行中用户可随时让 Tower 给某个 worker 传话、改优先级或停机，收尾时用 `/tower teardown` 安全清理 worktree（自动保护含未提交改动或仍有存活 Agent 的工作树）。

## 按任务规模选执行方式

- **1～3 件不同形状的活** → 普通 **`Agent`**；
- **同一件事重复 5～128 遍（批审/批改/批调研）** → **`/swarm` + `AgentSwarm`**；
- **多人并行改代码、隔离 Worktree 且需独立 Review 再合并** → **`/tower`**。

其他项目如何派发和回收任务，见[六个 Agent 怎样分工](#/agent-runtime/architectures)。
