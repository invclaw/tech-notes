```mermaid
flowchart TD
    A["核对发送者和可用工具"] --> B["选择子会话与上下文模式"] --> C["检查深度和并发限制"] --> D["接受任务并返回标识"]
```

## 用 sessions_spawn 建立子任务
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

## 深度与工具权限怎样联动

OpenClaw 默认允许递归嵌套到 **Depth 5**（可在 `agents.defaults.subagents.maxSpawnDepth` 配 `1–5`），每一层只接收直接子级的 Announce，并按层级动态裁决工具表：

| 深度层级 | 默认角色 | 工具策略与递归权限 |
|---|---|---|
| **Depth 0** | 主 Agent（`agent:<id>:main`） | 完整工具权限，可随时派生 |
| **Depth 1 ～ `maxSpawnDepth - 1`** | 中间编排器（Orchestrator） | 保留 `sessions_spawn`、`subagents`、`sessions_list`、`sessions_history`；屏蔽外部发消息与系统工具；享有独立的 `maxConcurrent` 预算 |
| **Depth = `maxSpawnDepth`** | 叶子执行者（Leaf） | **自动剥离所有递归编排工具**，只负责产出结果与证据，从根源切断无限递归 |
