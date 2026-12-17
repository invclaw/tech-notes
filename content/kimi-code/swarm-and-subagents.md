> [!FOCUS] 一句话区分三层多 Agent
> Kimi Code 没有把所有并发场景硬揉成一个工具，而是清晰拆成三层：**`Agent`（1～3 个异构单任务）**、**`AgentSwarm`（2～128 个同构 Map-Reduce 批处理 + 自适应 429 拥塞控制）**，以及 **`/tower`（Git Worktree 隔离 + 独立 Reviewer 门禁合并的仓库级协作中控）**。

![Kimi Code v2 架构全景与三层多 Agent 协作](./assets/kimi-code-arch-swarm.svg)

---

## 1. 核心辨析：Subagent（`Agent`）vs Swarm（`AgentSwarm`）vs Tower（`/tower`）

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

---

## 2. Swarm 模式源码级原理（`features/swarm`）

### 2.1 强用户门控与独响应约束（`AgentSwarmService`）
- **绝不允许模型擅自开启高耗电 Swarm**：`AgentSwarmService.enter('tool')` 在代码中直接抛出校验错误。用户输入 `/swarm` 为常驻开启，输入 `/swarm <任务>` 则以 `trigger = 'task'` 启动并在**当前回合结束（`onCoreTurnLifecycle.onEnded`）时自动关闭**。
- **防审批刷屏**：若当前处于 `manual` 手动审批模式，TUI 在启动 Swarm 前会弹出专门的权限切换引导框（建议切为 `auto` 或 `yolo`），避免上百个并发子 Agent 卡死人工审批。
- **Loop Hook 单响应独占**：在主循环注册 `tool.batch-starting` 钩子，只要一次模型响应包含 `AgentSwarm` 且同时混有其他工具（或包含多个 `AgentSwarm`），直接在执行前拦截并提示模型串行调用或合并为单个 Swarm。

### 2.2 `AgentSwarm` 工具契约与前置硬校验

```json
{
  "description": "审计核心鉴权与路由文件的空指针风险",
  "subagent_type": "explore",
  "prompt_template": "审查 {{item}} 中的边界空指针与未捕获异常，给出行号与修复建议。",
  "items": ["src/auth.ts", "src/session.ts", "src/router.ts"],
  "resume_agent_ids": {
    "ag_prev_timeout_01": "continue"
  },
  "model": "fast-subagent"
}
```

启动任何子 Agent 前，工具执行 4 项原子校验（一处不合全批拒启）：
1. 未传 `resume_agent_ids` 时，`items` 必须 **≥ 2**（单任务退回普通 `Agent`）；
2. `items` + `resume_agent_ids` 总数 **≤ 128**；
3. `prompt_template` 必须含精确占位符 **`{{item}}`**，且展开后的所有 prompt **严格去重**；
4. 仅 `resume` 无新 `items` 时禁止传 `model`（恢复的子 Agent 沿用其原模型与原类型）。

执行时 `resume_agent_ids` 优先于新建 `items` 启动；每个成员默认超时 **2 小时**（`KIMI_CODE_SWARM_TIMEOUT_MS`，设为 `0` 不限时）。全批收敛后输出统一 XML `<agent_swarm_result>`——**只要存在任意 `failed` / `aborted` 或异常 `stop_reason`，自动追加 `<resume_hint>`**，引导主 Agent 下一轮仅续跑掉队成员。

### 2.3 最硬核的底座：`AgentRunBatch` 阶梯启停与自适应 429 拥塞控制

为防止 128 个并发子 Agent 瞬间打爆推理服务配额，Kimi Code 在 `agentRunBatch.ts` 中实现了一套**类 TCP AIMD（乘性/步进减、稳态加性增）拥塞控制调度器**：

```mermaid
flowchart TD
    Start["批量任务进入 pending 队列（≤128）"] --> Normal["正常发车模式<br/>先立即放行前 5 个，之后每 700ms 匀速发车 1 个"]
    Normal -->|"成员触发 429 Rate Limit<br/>（且非全场最后 1 个未完任务）"| Suspend["发出 subagent.suspended<br/>原地挂起插回队头，保留原 agentId"]
    Suspend --> RL["进入 rateLimitMode<br/>初始容量 = max(1, 已成功数) - 1<br/>单任务指数退避 3000ms × 2^(n-1)"]
    RL -->|"持续遇 429"| Shrink["每 2000ms 最多再缩容 -1（保底 1）<br/>若首响前即限流则全局间隔翻倍"]
    RL -->|"有成员顺利 onReady 就绪"| Reset["全局发车间隔重置回 3000ms"]
    Reset --> Wait3m{"平稳运行满 3 分钟<br/>无新 429？"}
    Wait3m -->|"是"| Grow["rateLimitCapacity += 1<br/>缓慢探顶恢复并发"]
    Wait3m -->|"否"| RL
```

---

## 3. 普通 `Agent` 后台治理与 Tower 研发中控

### 3.1 普通 `Agent` 与后台任务工具组
- **防白干的局部保留**：前台或后台运行的 `Agent` 如果被 `TaskStop` 停止、超时或失败，父 Agent 依然会收到它在结束前已写出的文本（标记 `[partial output]`）以及其 `agent_id`，可直接凭 `resume` 原地接着做；
- **配套工具组**：`TaskList`、`TaskOutput`（非阻塞快照：最多 32KB 预览 + 完整落盘路径 `output_path`）、`TaskStop`，以及实验性 **`WaitFor`**（上限 90 秒，支持等待期间按 `Enter` / `Ctrl-S` 注入新用户输入提前唤醒，且已由 `WaitFor` 汇报的任务不再重复推送自动完成通知）。

### 3.2 Tower 模式（`/tower`）工作流
当任务需要多人并行改代码且互不踩文件时，开启 `/tower on`：
1. 主 Agent 变身 Tower，初始化 `.tower/` 并把目标拆分为独立 `mission`；
2. 每个 build mission 自动创建专属本地 **Git Branch + Worktree**，worker 在独立工作树内以 `Never Ask` 自动开发提交；
3. 开发完成后，Tower 派发**独立只读 Reviewer** 审查对应分支，只有通过检查的分支才会合并回本地 `base branch`；
4. 运行中用户可随时让 Tower 给某个 worker 传话、改优先级或停机，收尾时用 `/tower teardown` 安全清理 worktree（自动保护含未提交改动或仍有存活 Agent 的工作树）。

---

## 4. 实战选型口诀与六家横评入口

- **1～3 件不同形状的活** → 普通 **`Agent`**；
- **同一件事重复 5～128 遍（批审/批改/批调研）** → **`/swarm` + `AgentSwarm`**；
- **多人并行改代码、隔离 Worktree 且需独立 Review 再合并** → **`/tower`**。

> [!NOTE] 横向对照其他五大开源 Agent 的子 Agent 实现
> - [OpenClaw：Gateway 托管 + Yield 交接](#/openclaw/sessions-and-agents/subagents)
> - [Codex：Rust Thread 树 + V2 邮箱协作](#/codex/core/subagents)
> - [OpenCode：单一 subagent 工具 + 门铃回投](#/opencode/agents-and-permissions/subagents)
> - [Pi：独立子进程扩展 vs Durable 插件](#/pi/extensions-and-isolation/subagents)
> - [DeepSeek Harness：能力接缝 + 树形控制四件套](#/deepseek-harness/sandbox-ptc-gui/subagents)
