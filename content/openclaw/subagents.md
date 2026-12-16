> [!FOCUS] 核心设计思想
> OpenClaw 把子 Agent 抽象为 **Gateway 托管的独立子 Session**，以**「非阻塞派发（`sessions_spawn`）+ 让权挂起（`sessions_yield`）+ 逐级回报（Announce）」**为核心骨架，彻底消灭轮询空转，并用**深度剥权 + Sender 策略快照**锁死递归与越权边界。

![五大主流 Agent 子 Agent 架构全景](./assets/subagent-architectures.svg)

---

## 1. 整体调用与唤醒生命周期

与“调用一个同步工具死等子 Agent 跑完”不同，OpenClaw 的常规委派完全采用**事件驱动的异步两段式**：

```mermaid
sequenceDiagram
    participant P as 父 Agent（主会话）
    participant GW as Gateway 子代理注册表
    participant C as 子 Agent（subagent 独立会话）

    P->>GW: 1. sessions_spawn(task, context="isolated"|"fork")
    GW-->>P: 立即返回 runId / childSessionKey（不阻塞）
    GW->>C: 异步入队启动子 Session（继承 Sender 策略快照）
    P->>GW: 2. sessions_yield() 主动交出本轮控制权
    Note over P,GW: 持久化 yield 意图、冻结子批次 ID、释放并发槽位
    C->>C: 独立执行 ReAct 循环与工具调用
    C-->>GW: 3. 子级完成，提交最终结果
    GW->>P: 4. requesterSettleWake 唤醒父级继任 Turn（携带 Announce 结果）
    P->>P: 综合子级结果交付用户（若仍有同批未完可输出 NO_REPLY 静默续等）
```

> [!TIP] 为什么禁止轮询？
> Gateway 会在普通轮次自动向父级注入紧凑的 `Active Subagents`、`Recently Completed Subagents` 与 `Child results awaiting delivery` 状态视图（任务与结果均以数据块引用防提示词注入），模型无需写 `sleep` 循环或反复查列表。

---

## 2. 核心函数底层原理逐一拆解

### 2.1 `sessions_spawn`：非阻塞派发、上下文分叉与权限准入

**解决什么问题**：在不阻塞父轮的前提下，安全拉起本地原生子会话、外部 [ACP 协议](#/agent-protocols/acp-and-a2a) Harness，或云端工作节点上的子任务。

```json
{
  "task": "审查当前 PR 的鉴权变更并列出风险点",
  "taskName": "auth-review",
  "label": "鉴权变更审查",
  "context": "isolated",
  "runtime": "subagent",
  "cwd": "/path/to/repo",
  "runTimeoutSeconds": 300
}
```

**内部执行管线与关键边界**：
1. **来源与 Sender 权限校验**：先捕获当前发起者（Sender）的策略快照。受群聊/渠道/单发送者策略限制的调用方，**只能派生同 `agentId` 的隐藏子助手**，禁止 `visible: true`、跨 `agentId` 或逃逸既定工作区根目录；若指定 `runtime: "acp"` 但外部 ACP 运行时无法强制执行继承的禁用工具或文件系统限制，直接拒绝启动。
2. **上下文模式决策（`isolated` vs `fork`）**：
   - 普通派生默认 **`isolated`**（创建干净子 transcript，省 Token、防干扰）；
   - 线程绑定（Thread-bound）派生默认 **`fork`**（拷贝父级当前对话历史，含最新接受的 `/steer` 引导）；
   - **超限安全降级**：若请求的 `fork` 历史超过父上下文体积上限（统计含最新工具输出并尊重压缩/重置边界），运行时自动退回 `isolated` 并在返回值里附注原因，避免子级一启动就溢出。
3. **运行时与放置路由**：
   - `runtime: "subagent"`（默认）：走原生子 Session 队列，受 `maxChildrenPerAgent`（默认 5）与 `maxConcurrent`（默认 8）约束，子会话键为 `agent:<agentId>:subagent:<uuid>`；
   - `runtime: "acp"`：路由至外部 ACP Harness（如 `claude`、`codex`、`opencode`），支持 `resumeSessionId` 与 `streamTo: "parent"`；
   - **`placement` 云端放置**：默认本地执行；若指定云端 `profile`，要求显式 `visible: true` + `worktree: true`，且**配置非法或云端失败绝不静默回退本地**。
4. **交付模式分流**：常规任务默认走异步 Announce 回报；若需在当前 Turn 内同步汇集结果，则传 **`collect: true`**（进入 Collector 通道，配合 `agents_wait` 显式拉取）。

---

### 2.2 `sessions_yield`：主动让权与六阶段所有权移交

**解决什么问题**：父 Agent 派发完 3 个并行子任务后，既不能在当前工具调用里死等（占着执行槽位且无法响应新消息），又不能草率直接回复用户“已完成”。`sessions_yield` 将“等待子任务”转化为**持久化挂起 + 事件唤醒继任 Turn**。

```mermaid
flowchart LR
    Call["调用 sessions_yield()"] --> Check{"存在未结算子任务 /<br/>带通知的后台命令？"}
    Check -->|"无任何挂起项"| NoPend["返回 status: nothing_pending<br/>不暂停本轮，直接答复用户"]
    Check -->|"后台 exec 已提前退出"| Exited["直接返回 exitedExecs 结果<br/>不空等，继续推理"]
    Check -->|"本轮有新用户消息未回执"| Ack["要求先给简短 acknowledgment<br/>防止用户石沉大海"]
    Check -->|"确认有未完子任务"| Freeze["持久化 yield 意图 + 冻结子批次 ID<br/>推进批次代次 + 释放当前 Turn 占用"]
    Freeze --> Wake["任一子级完成后触发 requesterSettleWake<br/>拉起继任 Turn 接管原请求者血缘"]
```

- **部分到达如何处理**：同批 3 个子任务中第 1 个先完成时，注册表就会唤醒父级并告知“还有哪几个兄弟在跑”。如果父级不是子 Agent 且暂无必要打扰用户，可直接输出精确静默令牌 **`NO_REPLY`** 结束本轮，等待剩余兄弟继续唤醒；而子 Agent 编排器不允许 `NO_REPLY`，必须汇总向上交付。
- **Collector 禁止自 Yield**：用 `collect: true` 派生的子任务结果需显式拉取，不能靠 Announce 唤醒，因此嵌入执行器会对 Collector 隐藏或拒绝 `sessions_yield`。

---

### 2.3 `sessions_send`：三模式跨会话通信与恢复挂起子级

**解决什么问题**：对仍在运行、已空闲或已 yield 挂起的子 Agent 进行纠偏、追问或仅附加背景信息，避免把“打断重来”与“静默记事”混为一谈。

| `mode` 参数 | 底层行为 | 是否唤醒空闲目标 | 典型场景 |
|---|---|---|---|
| **`steer`** | 在支持的安全边界将新指示注入**运行中**的子 Turn（若目标已空闲则拒绝） | 否（仅限运行中） | 子 Agent 跑偏了，中途纠偏方向 |
| **`followup`** | 启动或排队新一轮 Turn；若目标正处于 `yield` 挂起态，默认自动延续其原任务与原汇报目标 | 是 | 追问已完成的子 Agent、补充新需求 |
| **`notify`** | 仅写入目标的有界进程内系统事件队列，返回 `runStarted: false`（不跨重启持久化） | 否 | 附带一条非紧急上下文，等目标下次自己醒来再看 |

---

### 2.4 `subagents` 与 `agents_wait`：状态治理与同步收集边界

- **`subagents`（只读巡检 + 级联中止）**：
  - 列出当前会话树拥有的原生子任务（`runId`、`childSessionKey`、状态、交付状态，以及外部挂起子级的 `pausedForMs`）；
  - `action: "cancel"` 需要当前控制器权限（仅有历史读权限不能取消），会**级联中止目标及其所有后代**；
  - **刻意禁止 `action: "wait"`**：传入会直接触发 Schema 校验失败，并在报错里明确指向 `sessions_yield`（Announce 路径）或 `agents_wait`（Collector 路径）。
- **`agents_wait`（同步收集器）**：仅配合 `sessions_spawn({ collect: true })` 使用，传入 `ids: [runId, ...]` 在当前轮次内等待收集结果，适合脚本化或单轮内必出结论的短任务。

---

## 3. 嵌套深度、工具策略与横向对照

OpenClaw 默认允许递归嵌套到 **Depth 5**（可在 `agents.defaults.subagents.maxSpawnDepth` 配 `1–5`），每一层只接收直接子级的 Announce，并按层级动态裁决工具表：

| 深度层级 | 默认角色 | 工具策略与递归权限 |
|---|---|---|
| **Depth 0** | 主 Agent（`agent:<id>:main`） | 完整工具权限，可随时派生 |
| **Depth 1 ～ `maxSpawnDepth - 1`** | 中间编排器（Orchestrator） | 保留 `sessions_spawn`、`subagents`、`sessions_list`、`sessions_history`；屏蔽外部发消息与系统工具；享有独立的 `maxConcurrent` 预算 |
| **Depth = `maxSpawnDepth`** | 叶子执行者（Leaf） | **自动剥离所有递归编排工具**，只负责产出结果与证据，从根源切断无限递归 |

> [!NOTE] 横向延伸阅读
> - 对比线程级邮箱模型与默认全历史 Fork → [Codex 子 Agent 与多代理工具（V1/V2）](#/codex/core/subagents)
> - 对比单工具合一与门铃回投 → [OpenCode 子 Agent 后台执行与门铃回投](#/opencode/agents-and-permissions/subagents)
> - 对比极简扩展子进程与 Durable 插件 → [Pi 子 Agent 双范式](#/pi/extensions-and-isolation/subagents)
> - 对比能力接缝与树形控制四件套 → [DeepSeek Harness 子 Agent 与控制工具](#/deepseek-harness/sandbox-ptc-gui/subagents)
