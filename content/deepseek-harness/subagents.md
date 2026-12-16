> [!FOCUS] 核心设计思想
> DeepSeek Harness（`dsh`）将子 Agent 完整建模为 **Capability Seam（`ctx.subagents`）**：同一个 `startActivation` 接口下可自由混编**进程内全新/分叉会话**与**进程外 ACP / Codex / Claude Code / DSH SDK** 共 6 种后端；对模型侧则拆为**「委派工具 + 树形控制四件套」**，配合无消费 `wait_agent` 与共享任务板支撑大规模 Agent Teams 协作。

![五大主流 Agent 子 Agent 架构全景](./assets/subagent-architectures.svg)

---

## 1. 能力接缝架构：`ctx.subagents` 与 6 大可插拔后端

遵循 `dsh` 的 [「Service Definition + Provider + Consumer」接缝哲学](#/deepseek-harness/overview)，子 Agent 体系严格拆成三层：

```mermaid
flowchart TD
    subgraph Consumer["Consumer（面向模型的工具层）"]
        T1["tool-subagent<br/>按 provider 挂载具名委派工具（默认 subagent）"]
        T2["tool-subagent-control<br/>send_message / wait_agent / interrupt_agent / list_agents"]
        T3["Agent Teams<br/>共享任务板 + 任务策略"]
    end

    subgraph Seam["Service Definition（ctx.subagents 统一契约）"]
        Mgr["startActivation(spec) · 树形目录 · 树根共享并发池 · 权限校验"]
    end

    subgraph InProc["进程内 Provider（可多轮通信与冷恢复）"]
        P1["subagent-spawn-in-process<br/>全新干净子 Session"]
        P2["subagent-fork-in-process<br/>继承父级已完成历史"]
    end

    subgraph OutProc["进程外 Provider（一次性外部执行 + 完成通知）"]
        P3["subagent-acp（ACP 协议）"]
        P4["subagent-codex（Codex App-Server）"]
        P5["subagent-claude-code（Claude Agent SDK）"]
        P6["subagent-dsh-sdk（外部 Harness）"]
    end

    T1 --> Mgr
    T2 --> Mgr
    T3 --> Mgr
    Mgr --> InProc
    Mgr --> OutProc
```

### 双交付分流（`delivery: "parent" | "caller"`）
- **`delivery: "parent"`（模型工具默认）**：委派工具调用后立即返回，执行所有权移交运行时；子任务结束后由运行时自动向父收件箱投递完成通知（若子级结束前刚主动向父级发过消息，则避免重复发送）。
- **`delivery: "caller"`（PTC `run_code` / 工作流）**：程序调用方直接 `await activation.result` 拿到结构化结果，**不会额外向父 Agent 注入消息污染上下文**。

---

## 2. 核心函数底层原理逐一拆解

### 2.1 `subagent`（`@deepseek-ai/dsh-tool-subagent`）：镜像生命周期与受管理委派

每个配置好的 Provider 挂载一个独立的委派工具实例（默认工具名 `subagent`），**工具与其 Provider 同生共死**——Provider 卸载时工具自动注销，绝不出现悬空工具。

**最小调用示例**：
```json
{
  "name": "reviewer",
  "label": "审查并发写锁边界",
  "task": "核对 packages/session 中 POSIX flock 与 Win32 信号量的错误处理边界。"
}
```

**内部关键机制**：
1. **树形路径命名**：`name` 在调用方的直系子级内唯一（不能为保留根名 `lead`，省略时自动分配 `agent-1`、`agent-2`）。对外返回 `started subagent <完整树路径>`（例如 `reviewer/checker`），且**不等待子任务结果**。
2. **随上下文变化的防幻觉措辞**：工具描述根据 `provider.inheritsParentContext` 动态生成——全新 `spawn` 后端明确告诉模型 *"it does not see this conversation"*，`fork` 后端明确告知 *"it does not see the current in-flight turn"*，杜绝模型误以为子级知道当前轮内容而漏交代背景。
3. **深度与目录边界**：
   - 子级默认继承调用方当前工作区目录，面向模型的工具**不暴露任意 `cwd` 参数**（防止越界）；
   - `maxDepth`（Host 默认 `1`，`0` 禁止委派）在每次启动时检查当前深度；面向外部进程后端可设为 `'provider-managed'` 把深度预算交给对方。
4. **Preset 白名单与模型路由预检**：
   - 进程内 `spawn` 支持通过 `allowedAgentPresets` 开放受控的 `agent_preset` 枚举；
   - 开启 `modelSelection` 后，模型若覆盖路由必须**成对提供 `provider` + `model`**（传 `reasoning_effort` 必须同时提供前两者），创建子级前先经实时 LLM 适配器做路由预检，拒绝时自动提示模型调用 `list_subagent_models` 查询可用列表。

---

### 2.2 `send_message`：树形寻址、运行 Steer 与离线冷恢复

**解决什么问题**：打破只能“父调子”的僵硬限制，允许同一棵 Subagent 树内的任意成员（包括根 `lead`、父子与同级）通过可读名称通信。

- **寻址解析与二次授权**：支持树路径名（`lead`、`reviewer/checker`）或原始 `SessionId`。先通过 `ctx.subagents.resolveName()` 映射为 `SessionId`（映射本身不赋权），再由 `ctx.subagents` 校验树成员资格与目标类型——**自身、无关树、进程外一次性后端、未知名称都会报错拒绝**。
- **两态自适应投递**：
  - **目标工作中**：作为 **Steer 输入**进入目标下一步（Next-Step Inbox）；
  - **目标不活跃（离线/已完成）**：触发**按需冷恢复**拉起新一轮 Turn——且**只恢复目标节点本身，其创建祖先保持离线**，极大节省资源；
  - 投递成功后立即返回收件箱接受回执 `messageId`（不等待对方回复），每条消息带 `Agent <sender-name> sent a message:` 前缀与 `relay` 元数据写入不可变日志。

---

### 2.3 `wait_agent`：订阅先行、不消费消息与防 `run_code` 忙等

`dsh` 的 `wait_agent` 是极干净的**纯事件同步原语**，专门针对“模型普通调用”与“在 PTC `run_code` 脚本循环内调用”做了防忙等设计：

```mermaid
flowchart TD
    In["wait_agent(timeout_ms ∈ [10s, 3600s])"] --> Sub["1. 先订阅 agent/inbox/inserted 与 agent/disposed<br/>（订阅先于检查，绝不漏掉并发缝隙里的到达事件）"]
    Sub --> Check["2. 扫描当前调用者 agent.inbox.nextStep"]
    Check --> Seen{"存在未被本次 rootCallId<br/>报告过的新消息 ID？"}
    Seen -->|"有新消息"| Rec["记录已报告 ID 集合到 WeakMap(agent, rootCallId)<br/>拆除监听器，返回 { timedOut: false }"]
    Seen -->|"暂无新消息"| Block["阻塞等待收件箱事件 / 超时 / Abort / 插件卸载"]
    Block -->|"新消息到达"| Rec
    Block -->|"超时"| TO["拆除监听器，返回 { timedOut: true }"]
```

- **绝不消费收件箱消息**：`wait_agent` 返回 `{ timedOut: false }` 后，消息仍然留在 `nextStep` 收件箱里，等当前工具或 `run_code` 执行完后再由主循环统一提交日志并喂给模型，严守 [`Model-visible = Logged`](#/deepseek-harness/loop-and-compaction) 不变量。
- **杜绝 `run_code` 死循环忙等**：在同一次 `run_code`（同一个 `rootCallId`）里，如果代码连续两次调用 `wait_agent()`，第二次会自动跳过前一次已经报告过的 pending ID，必须等到**真正有新输入到达或超时**才返回。
- **精确唤醒边界**：仅响应当前调用者下一步收件箱的代理消息、完成通知与用户引导；排队的下轮消息、任务板变更或其他 Agent 状态变化不会误唤醒它。

---

### 2.4 `interrupt_agent` 与 `list_agents`：分级中断与树拓扑投影

| 函数 | 权限与行为原理 |
|---|---|
| **`interrupt_agent(agent)`** | **仅允许打断自己的后代**（传自身、同级或非后代直接报错）。**本地可继续子级**仅停止当前 Turn（排队消息保留，后续 `send_message` 可继续）；**外部进程后端**则永久终止，不可恢复。调用在停止请求被接受时即返回，不阻塞等目标静止。 |
| **`list_agents()`** | 从在线树根出发做无游标前序遍历，结合在线注册表细化状态（`running` / `inactive` / `unsupported` / `corrupt` / `unavailable`），同时返回树根共享名额池的 `{ running, limit, agents }`（含启动中、驻留、停止中与外部子级，不含根 `lead`；外部条目被省略，普通 Session 分叉形成独立树）。 |

> [!NOTE] 横向延伸阅读
> - 对比控制面 Yield 挂起与 Announce 逐级上浮 → [OpenClaw 子 Agent 与 Yield 交接](#/openclaw/sessions-and-agents/subagents)
> - 对比 Rust 原生 Thread 树与 V2 邮箱 → [Codex 子 Agent 与多代理工具（V1/V2）](#/codex/core/subagents)
> - 对比单一工具与门铃收件箱回投 → [OpenCode 子 Agent 后台执行与门铃回投](#/opencode/agents-and-permissions/subagents)
> - 对比极简扩展子进程与 Durable 插件 → [Pi 子 Agent 双范式](#/pi/extensions-and-isolation/subagents)
