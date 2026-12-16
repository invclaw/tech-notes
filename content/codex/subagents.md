> [!FOCUS] 核心设计思想
> Codex 把子 Agent 彻底同构化为 **`CodexThread` 线程树**，并由 `LocalAgentControl` 统一做并发配额、深度护栏与权限交集收敛。从 **MultiAgent V1 到 V2**，它完成了一次关键演进：**从“按 ThreadId 轮询终态 + 手动关闭”升级为“层级 `task_name` + 默认全历史 Fork + 异步邮箱唤醒”**。

![五大主流 Agent 子 Agent 架构全景](./assets/subagent-architectures.svg)

---

## 1. 底层实现：`CodexThread` 树与 `LocalAgentControl`

Codex 的子 Agent 不是轻量级单次 LLM 调用，而是完整的持久化 `CodexThread` 实例（拥有自己的 Rollout、Turn 状态机、工具沙箱与角色配置），底层由四个 Rust 组件协同支撑：

```mermaid
flowchart TD
    Parent["父 CodexThread"] -->|"spawn_agent / send_message / wait_agent"| Ctrl["LocalAgentControl（本地多代理控制面）"]
    Ctrl --> Guard["spawn_guard + budget<br/>并发槽位与嵌套深度护栏"]
    Ctrl --> Role["agent-roles<br/>内置 explorer / awaiter 等角色模板"]
    Ctrl --> Perm["权限交集收敛<br/>intersect_effective_permission_profiles<br/>（子级权限绝不能大于父级）"]
    Ctrl --> Mail["mailbox + agent-graph-store<br/>异步邮箱队列与协作拓扑图"]
    Guard --> Child["子 CodexThread<br/>继承/隔离历史 + 独立 Worktree 隔离"]
    Child -->|"邮箱消息 / 终态事件"| Mail
    Mail -->|"MailboxActivity / Steered"| Parent
```

- **权限绝不放大**：派生子线程时，内核计算父线程与角色配置的**权限交集**，防止子 Agent 借由切换角色突破父级的只读或沙箱边界；
- **角色与拓扑基础设施**：内置 `agent-roles`（如只读探索 `explorer.toml`、等待监控 `awaiter.toml`）、`agent-graph-store`（持久化协作关系图）以及 `agent-message-board`（跨 Agent 异步消息板）；
- **状态同步感知**：主线程上下文压缩时会通过 [`WorldState`](#/codex/core/compaction) 重算多 Agent 模式开关与可用角色，避免压缩后“忘记”协作能力。

---

## 2. V1 与 V2 协作工具面演进对比

| 演化维度 | **MultiAgent V1（`multi_agent_v1` 命名空间）** | **MultiAgent V2（邮箱 + 路径协作）** |
|---|---|---|
| **寻址标识** | `agent_id`（原始 `ThreadId`）+ 昵称 | 层级 **`task_name`** 路径（如自定分工名） |
| **默认历史继承** | `fork_context: false`（默认干净起步） | **`fork_turns: "all"`（默认继承父线程完整历史）**，可选 `"none"` |
| **消息与续跑** | 单一 `send_input(interrupt?)` | 显式拆分为 **`send_message`（只投邮箱不启 Turn）** 与 **`followup_task`（触发新 Turn / 边界注入）** |
| **`wait_agent` 语义** | 阻塞等待指定代理进入终态，直接返回最终输出 | **只等待任意活跃代理的邮箱更新/终态信号**（遇用户 Steer 提前打断），返回摘要而不重复吐正文 |
| **生命周期回收** | 完成后仍占并发名额，必须手动 **`close_agent`** 级联关闭（可 `resume_agent` 复活） | 拆分为 **`interrupt_agent`（仅停当前 Turn）** 与 **`stop_agent`（停 Turn 并释放槽位，收到消息可自动重夺槽位恢复）** |

---

## 3. 核心函数底层原理逐一拆解

### 3.1 `spawn_agent`：线程派生、历史分叉与元数据控制

**V2 最小调用示例**：
```json
{
  "task_name": "fix-auth-tests",
  "agent_type": "explorer",
  "fork_turns": "all",
  "message": "定位并复现登录鉴权单测失败的根因，不要修改代码。"
}
```

**内部执行步骤**：
1. **入参解析与安全检查**：反序列化严格开启 `deny_unknown_fields`；校验 `environment_ids` 开关（跨环境执行默认关闭）；在 V2 中 `message` 字段标记 `.with_encrypted()`，区分工具直出与加密通信载体（`AgentMessage::Plaintext` vs `Encrypted`），防止模型内部协作文本被非预期暴露。
2. **历史构建策略（`fork_turns` / `fork_context`）**：
   - **`fork_turns: "all"`（V2 默认）**：调用 `prepare_forked_history` 复制父线程既有历史，使子线程天然知晓前文并高概率命中服务端 [Prompt Cache](#/llm-protocols/openai-responses)；
   - **`fork_turns: "none"`**：以干净历史启动，仅携带初始任务提示，适合与前文无关的独立调研。
3. **角色叠加与并发准入**：应用 `apply_role_to_config` 注入角色模型/推理强度/系统指令（未指定 `model` 时强制继承父模型），通过 `spawn_guard` 预占并发名额并分配昵称，再启动后台 `CodexThread` 执行初始输入。
4. **结构化事件发布**：向 App-Server / UI 发送 `SubAgentActivityItem(Started)` 和遥测指标，立即返回 `task_name`（及可选 `nickname`），**绝不阻塞等待子线程结束**。

---

### 3.2 `send_input`（V1）→ `send_message` & `followup_task`（V2）

**为什么要把一个工具拆成两个？**
在多 Agent 协同中，“给正在干活的队友留个便条”和“把一个已经空闲的队友叫醒派新活”是完全不同的控制语义：

- **`send_message`（V2，纯投递）**：把消息及时投进目标代理的邮箱，**不会触发新的 Turn**。适合向正在运行的同级或父级回报进展、补充上下文，避免把已经收尾的代理意外拉起空烧一轮 Token。
- **`followup_task`（V2，驱动执行）**：仅允许发往非根目标代理——如果目标处于空闲，**立即触发一个新 Turn**；如果目标正在运行，则在**采样消息边界或当前待处理工具完成后**注入（平滑插话，不破坏工具调用/结果配对）。
- **`send_input`（V1，兼容模式）**：通过 `interrupt: true | false` 切换“立刻打断当前任务改向”或“入队等待”。

---

### 3.3 `wait_agent`：订阅先行与三路唤醒模型

V2 的 `wait_agent` 是极典型的**防竞态信号原语**，其核心执行逻辑只有三步：

```mermaid
sequenceDiagram
    participant M as 父模型
    participant W as wait_agent 处理器
    participant S as Session 输入/邮箱订阅器

    M->>W: wait_agent(timeout_ms?)
    W->>W: 校验并钳制 timeout_ms ∈ [min, max]
    W->>S: 1. 先 subscribe_input_activity（订阅先于检查，杜绝竞态丢事件）
    W->>S: 2. tokio::time::timeout(wait_for_activity(rx, pending))
    alt 任一子代理邮箱有新消息或终态通知
        S-->>W: WaitOutcome::MailboxActivity
    else 用户在当前回合发起 Steer 插话
        S-->>W: WaitOutcome::Steered（立即提前解除等待）
    else 超时无活动
        S-->>W: WaitOutcome::TimedOut
    end
    W-->>M: 返回唤醒摘要（不含大段消息正文，正文由邮箱正常注入）
```

- **为何不直接返回正文？** 避免同一份长报告既出现在 `wait_agent` 的工具返回值里，又出现在后续邮箱通知里造成双倍 Token 消耗；
- **为何响应用户 `Steered`？** 一旦用户在父 Agent 等待期间发了新指示，立刻打断等待让父级第一时间回应人类，不让用户干等超时。

---

### 3.4 生命周期控制：`list_agents`、`interrupt_agent`、`stop_agent` 与 `close_agent`

| 函数名 | 版本 | 核心原理与状态变化 |
|---|---|---|
| **`list_agents`** | V2 | 列出当前协作树中的活跃/历史子代理路径、状态与角色，供模型按需发现目标 |
| **`interrupt_agent`** | V2 | 仅中断目标代理**当前正在跑的 Turn** 并返回其原状态；代理保持可用，仍可接收后续 `send_message` / `followup_task` |
| **`stop_agent`** | V2 | 停止 Worker 当前 Turn 并**释放其并发槽位**；后续若有消息到达（或队列中已有消息），Worker 可重新申请槽位自动恢复；甚至可指向自身路径声明“本批做完即停” |
| **`close_agent` / `resume_agent`** | V1 | V1 完成后的子线程不会自动释放并发配额，必须调用 `close_agent` 级联关闭代理及其后代；需要复用已关闭线程时再用 `resume_agent` 唤醒 |

> [!NOTE] 横向延伸阅读
> - 对比控制面 Yield 挂起与 Announce 逐级上浮 → [OpenClaw 子 Agent 与 Yield 交接](#/openclaw/sessions-and-agents/subagents)
> - 对比单一 `subagent` 工具与门铃回投 → [OpenCode 子 Agent 后台执行与门铃回投](#/opencode/agents-and-permissions/subagents)
> - 对比能力接缝与树路径控制四件套 → [DeepSeek Harness 子 Agent 与控制工具](#/deepseek-harness/sandbox-ptc-gui/subagents)
