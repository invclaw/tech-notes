## Turn 与 Step 的事件边界

DeepSeek Harness 清晰区分 **Step（单次模型请求 + 它触发的工具批次）** 与 **Turn（零或多个 Step，从领取首条输入到不再欠下任何工作）**：

```mermaid
flowchart TD
    In["入站输入进入 Inbox<br/>（含普通消息 / Steer / 注入上下文）"] --> TS["turn/start（持久事件）"]
    TS --> Claim["领取本步输入 + 组装 System Prompt 与工具 Schema"]
    Claim --> Pre["agent/pre-step（瀑布拦截）<br/>可接纳 / 改写 / 拒绝（拒绝则不消耗 Step）"]
    Pre -->|"enter"| SS["step/start → agent/request → prepareCall"]
    SS --> Commit["同步提交 system/message + user/message<br/>（异步准备期取消则两者均不落盘）"]
    Commit --> Derive["deriveMessages() 从日志派生并冻结不可变请求"]
    Derive --> Stream["llm/stream 推流 → agent/assistant-stream 实时帧"]
    Stream -->|"失败/重试"| Att["记录 assistant/attempt（不进入模型历史）<br/>→ agent/request-error 决定重试或报错"]
    Stream -->|"成功"| Msg["记录 assistant/message（嵌入紧凑带时间 stream）"]
    Msg --> Tools["工具批次执行：tool/call → pre/execute/post → tool/result"]
    Tools --> SE["step/end"]
    SE --> More{"工具欠下新请求，或有 Steer/下一步输入？"}
    More -->|"是"| Claim
    More -->|"否"| Stop["agent/turn-stopping（串行终局检查点）→ turn/end"]
```

### 三域事件分工
- **Session Events（持久事实）**：`turn/*`、`step/*`、`system/message`、`user/message`、`assistant/message`、`assistant/attempt`、`tool/*`——凡是重启后仍需回放的状态都写进日志；
- **Agent Events（实时控制与拦截）**：
  - `agent/pre-step`、`agent/request`、`llm/stream`、`agent/request-error` 是 **waterfall（瀑布式）**，监听器必须显式调用 `next()` 才能往下委托；
  - `agent/turn-stopping` 是 **serial（串行终局检查点）**，允许插件在回合即将结束前做最后一次续跑或收尾检查；
- **Capability Events（能力策略）**：`fs/*`、`tools/*`（`pre-execute` / `execute` / `post-execute`）、`telemetry/*`，避免模块间循环依赖。

### 工具执行流水线的三大精细设计（`dsh-tools`）
1. **规范输出契约（Canonical Output）**：每个注册工具不仅声明入参 Schema，还必须声明**无损 JSON 输出 Schema** + 两个纯函数投影：`render(args, value)`（给模型看的内容块）与 `presentCall` / `presentResult`（无副作用的 UI 展示意图——实时流与历史日志回放共用同一套纯函数，保证刷新后 UI 零漂移）；
2. **显式并发安全分类器（`isConcurrencySafe(args)`）**：模型单步发出多个工具调用时，只有显式返回 `true` 的调用才会进入并发滚动池，其余自动落入串行屏障（Barrier），且在真正启动前按参数动态分类；
3. **严格白名单防元数据泄漏**：面向模型的 `schemas()` 仅暴露 `name` / `description` / `parameters`，`timeoutMs`（协作超时预算）、`isConcurrencySafe`、`execute` 等宿主元数据绝不进入模型上下文。

## 沿伪代码走一轮

下例沿用 [ReAct 记号](#/agent-runtime/react)，分别标出模型决策、执行和观察。函数名归纳职责，省略部分异常分支。

```python
def run_dsh_turn(agent):
    log("turn/start")
    while work_is_owed(agent):
        check_cancel()
        accepted = pre_step(claim_inputs_and_assemble())
        if accepted.rejected:
            break                                 # 不启动这一个 Step
        log("step/start")
        prepared = prepare_model_call(accepted)    # 此时取消不提交候选输入
        commit_accepted_input_and_system_updates()
        context = derive_messages_from_log()       # 模型可见历史由日志派生
        output = llm(prepared, context, tools)       # R
        log_assistant_message(output)
        observations = execute_guarded_tool_batch(output.tool_calls)  # A
        log_tool_results(observations)              # O
        log("step/end")
        if tools_owe_next_request() or has_next_step_input():
            continue                               # 下一 Step 再调用模型
        if turn_stopping_hooks_request_more_work():
            continue
        break
    log("turn/end")
```

**默认驱动是 ReAct 风格，“一切皆插件”说明这条循环也可以被替换。** 事件驱动解决拦截、记录与解耦，并没有消除模型—工具反馈回路；失败尝试另记日志，不能直接当成功的模型历史回放。 核对依据：[默认循环职责](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/core/agent-loop/README.md) · [Turn flow](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/docs/architecture.md)。核对日期：2026-11-29。
