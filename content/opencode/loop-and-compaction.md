## 单个执行者和门铃信号

与 [OpenClaw 三层循环 + 退出前二次复查](#/openclaw/agent-loop/termination) 解决的是同一个本质问题——**如何保证单个 Session 严格串行，同时在“刚刚决定结束”的并发缝隙里绝不漏掉新来的用户消息或插话（Steer）？**

OpenCode 用一套非常干净的**门铃状态机**解决：

```mermaid
flowchart LR
    Idle["Idle 空闲"] -->|"wake / run"| Run["启动单 Fiber 执行<br/>持续 drain 收件箱（input / steer / 子Agent回报）"]
    Run -->|"执行中途新消息到达"| Bell["按响门铃（pendingWake）<br/>按宽作用域合并：input 覆盖 steer"]
    Bell -->|"本轮 drain 结束后发现门铃响过"| Run
    Run -->|"门铃安静 → 进入退出收尾"| Exit{"收尾清理期间<br/>门铃是否再次被按响？"}
    Exit -->|"安静"| Idle
    Exit -->|"响了"| Successor["立刻拉起继任 Fiber<br/>绝不遗弃缝隙消息"]
```

- **宽作用域合并**：如果执行期间先来了一条 `steer`、又来了一条普通 `input`，门铃只保留更宽的 `input` 作用域，避免重复空转；
- **写前认领（Write-Ahead Claim）防崩溃丢任务**：
  - 回合启动时，在同一 SQLite 事务里持久化写入一条“进行中认领（Claim）”；
  - 正常结束或用户主动打断时释放 Claim；
  - **如果是服务器关停、进程崩溃或 `SIGKILL`**，Claim 会留在数据库里——下次服务重启时直接扫描残留 Claim 自动续跑未完成的回合，**把崩溃恢复变成数据库的确定性属性，而不依赖可能根本跑不到的 shutdown hook**。

## 沿伪代码走一轮

下例沿用 [ReAct 记号](#/agent-runtime/react)，分别标出模型决策、执行和观察。函数名归纳职责，省略部分异常分支。

```python
def on_input(session, message):
    persist_to_inbox(session, message)
    coordinator.wake(session)                     # 唤醒，不为每条消息并发开循环

def drain_session(session):                        # 同一 Session 的单执行者
    claim_admitted_work(session)
    while current_turn_has_work():
        accept_input_at_allowed_boundary()        # Step 中途与 Turn 间边界不同
        context = prepare_context(session)
        output, observations = stream_model_and_run_tools(context)  # R → A → O
        persist_step(output, observations)
        if needs_continuation(output) or has_steering():
            continue                              # 仍然是结果 → 再请求模型
        close_current_turn()
        promote_next_queued_input_if_allowed()
    run_idle_checks()

# coordinator 在 drain / 收尾期间合并 wake；有新工作时继续或启动继任执行者
```

**门铃不是另一种推理算法，而是保证 ReAct 执行器单会话串行、不会漏输入的调度方式。** `stream_model_and_run_tools` 将一轮流式推理、授权和工具结算合写成一行；真实工具执行可与推流交叠。认领和恢复保护的是输入处理，不能据此推定外部工具副作用“恰好一次”。 核对依据：[门铃协调器](https://github.com/anomalyco/opencode/blob/4679fea038c4cd972c27a8b50dc8dcdb5e274aa1/packages/core/src/session/run-coordinator.ts) · [Step 执行](https://github.com/anomalyco/opencode/blob/4679fea038c4cd972c27a8b50dc8dcdb5e274aa1/packages/core/src/session/runner/step.ts)。核对日期：2026-11-29。
