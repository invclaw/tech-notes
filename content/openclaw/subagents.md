## 派发与异步执行

`sessions_spawn` 返回子运行与子会话标识。调用方据此跟踪任务，派发成功时子运行可能仍在队列中。

无依赖的父任务可继续执行。父任务依赖子任务结果时，`sessions_yield` 可释放当前执行机会，等待完成事件触发后续处理。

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

## 完成通知与结果交付

| 任务状态 | 父任务处理 |
|---|---|
| 收到子运行 ID | 记录任务与负责人，避免重复派发 |
| 子运行结束 | 检查结果是否有证据、是否失败或超时 |
| 结果回到父会话 | 合并证据，回答原始问题，保留尚未解决的部分 |

## 递归委派与权限继承

派生深度、并发配额和工具授权共同约束委派范围。调用者的资源访问边界在委派后仍需保持。

[子 Agent 文档](https://docs.openclaw.ai/tools/subagents)说明可用的运行时和回报方式。跨会话传递结果时，仍应把来自日志的内容当作待核对的数据。
