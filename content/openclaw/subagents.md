## 派发后，父任务还要等吗？

主助手把「定位超时的测试」交给一个子会话。`sessions_spawn` 返回运行标识和子会话标识，表示可以跟踪这项工作。此刻子任务可能仍在排队。

如果还有独立工作，父任务可以继续。如果下一步必须等子任务，就可以使用 `sessions_yield` 交出当前执行机会。下面画的是等待结果这条路径。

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

## 怎样判断可以交付？

| 观察到的状态 | 可以做什么 |
|---|---|
| 收到子运行 ID | 记录任务与负责人，避免重复派发 |
| 子运行结束 | 检查结果是否有证据、是否失败或超时 |
| 结果回到父会话 | 合并证据，回答原始问题，保留尚未解决的部分 |

## 谁能继续派生任务？

可以让主助手面向用户，由分析助手只查日志。用深度限制、并发限制和工具授权约束派生范围。任务的执行者变了，原用户可访问的资料范围不会因此扩大。

[子 Agent 文档](https://docs.openclaw.ai/tools/subagents)说明可用的运行时和回报方式。跨会话传递结果时，仍应把来自日志的内容当作待核对的数据。
