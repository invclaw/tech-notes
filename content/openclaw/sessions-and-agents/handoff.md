## sessions_yield 与控制权交接
父任务通过 `sessions_yield` 在子任务未完成时交还执行权，避免同步占用执行槽位。完成通知进入父会话后，运行时恢复后续处理。

```mermaid
flowchart LR
    Call["调用 sessions_yield()"] --> Check{"存在待完成的子任务或<br/>带通知的后台命令"}
    Check -->|"无任何挂起项"| NoPend["返回 status: nothing_pending<br/>不暂停本轮，直接答复用户"]
    Check -->|"后台 exec 已提前退出"| Exited["直接返回 exitedExecs 结果<br/>不空等，继续推理"]
    Check -->|"本轮有新用户消息未回执"| Ack["要求先给简短 acknowledgment<br/>防止用户石沉大海"]
    Check -->|"确认有未完子任务"| Freeze["持久化 yield 意图 + 冻结子批次 ID<br/>推进批次代次 + 释放当前 Turn 占用"]
    Freeze --> Wake["任一子级完成后触发 requesterSettleWake<br/>拉起继任 Turn 接管原请求者血缘"]
```

- **部分到达如何处理**：同批 3 个子任务中第 1 个先完成时，注册表就会唤醒父级并告知“还有哪几个兄弟在跑”。如果父级不是子 Agent 且暂无必要打扰用户，可直接输出精确静默令牌 **`NO_REPLY`** 结束本轮，等待剩余兄弟继续唤醒；而子 Agent 编排器不允许 `NO_REPLY`，必须汇总向上交付。
- **Collector 禁止自 Yield**：用 `collect: true` 派生的子任务结果需显式拉取，不能靠 Announce 唤醒，因此嵌入执行器会对 Collector 隐藏或拒绝 `sessions_yield`。

## sessions_send 的投递模式
`sessions_send` 的处理方式取决于目标运行状态和投递模式，支持运行中纠正、追加指令与附加上下文。

| `mode` 参数 | 底层行为 | 是否唤醒空闲目标 | 典型场景 |
|---|---|---|---|
| **`steer`** | 在支持的安全边界将新指示注入**运行中**的子 Turn（若目标已空闲则拒绝） | 否（仅限运行中） | 子 Agent 跑偏了，中途纠偏方向 |
| **`followup`** | 启动或排队新一轮 Turn；若目标正处于 `yield` 挂起态，默认自动延续其原任务与原汇报目标 | 是 | 追问已完成的子 Agent、补充新需求 |
| **`notify`** | 仅写入目标的有界进程内系统事件队列，返回 `runStarted: false`（不跨重启持久化） | 否 | 附带一条非紧急上下文，等目标下次自己醒来再看 |

## 显式等待与完成通知
- **`subagents`（只读巡检 + 级联中止）**：
  - 列出当前会话树拥有的原生子任务（`runId`、`childSessionKey`、状态、交付状态，以及外部挂起子级的 `pausedForMs`）；
  - `action: "cancel"` 需要当前控制器权限（仅有历史读权限不能取消），会**级联中止目标及其所有后代**；
  - **刻意禁止 `action: "wait"`**：传入会直接触发 Schema 校验失败，并在报错里明确指向 `sessions_yield`（Announce 路径）或 `agents_wait`（Collector 路径）。
- **`agents_wait`（同步收集器）**：仅配合 `sessions_spawn({ collect: true })` 使用，传入 `ids: [runId, ...]` 在当前轮次内等待收集结果，适合脚本化或单轮内必出结论的短任务。
