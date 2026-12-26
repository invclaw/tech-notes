```mermaid
flowchart TD
    A["接收用户输入"] --> B["调用模型，执行工具"] --> C["在工具边界处理插话"] --> D["收尾前检查排队追问"]
```

## 插话与追问的调度边界

Pi 使用两类队列区分当前回合的插话和后续任务。
1. 新消息写入活跃分支 → 从活跃分支投影出模型兼容消息 + 系统提示词 + 工具定义 + 技能简介（完整技能正文按需加载）；
2. 模型流式输出文本与工具调用 → 落盘并执行工具 → 记录工具结果（完成一个 Turn）；
3. **插话（Steering）与追问（Follow-up）边界清晰**：
   - **Steering 消息**在当前助手 Turn 结束后进入，直接影响下一轮决策；
   - **Follow-up 消息**等 Agent 彻底干完当前手头工作后才进入；
   - **中止（Abort）**立刻停掉当前运行，并把还没发出去的排队消息退回编辑器，不丢用户输入。

## 双层循环伪代码

下例沿用 [ReAct 记号](#/agent-runtime/react)，分别标出模型决策、执行和观察。函数名归纳职责，省略部分异常分支。

```python
def run_pi(user_input):
    record(user_input)
    while True:                                   # 外层：Follow-up
        needs_next_turn = True
        while needs_next_turn or steering_pending():
            check_cancel()
            prepare_next_turn_if_needed()         # 上层可在这里压缩
            record(take_steering())
            output = llm(prepare_context(history), tools)  # R
            record(output)
            observations = execute_tools(output.tool_calls)  # A
            record(observations)                  # O
            decision = finish_turn_hook(output, observations)
            if decision.end_agent:
                return finish()
            needs_next_turn = tool_batch_needs_follow_up() or decision.continue_agent
        if record_queued_followup_if_any():
            continue
        return finish()
```

**是 ReAct 风格，内层消化工具反馈与 Steering，外层接续 Follow-up。** 这里将显式 continuation 的调度合并成同一回边；源码还单独处理该分支。Agent 循环层与 Coding Agent 会话层要分开看：会话树、持久化和追加压缩并非每个极简循环都必须自带。 核对依据：[Pi runLoop 源码](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)。核对日期：2026-11-29。
