## 三个不同的结束信号

工具批次完成只说明这批调用有了结果。模型给出答复后，宿主还要核对是否已经交付、是否有已接纳的输入在等待。图中三层是对执行职责的归纳。

![OpenClaw Agent Loop 三层嵌套循环架构](./assets/openclaw-agent-loop.svg)

## 六种常见分支

| 情形 | 运行时接下来做什么 |
|---|---|
| 给出正常答复 | 停止当前推理，核对待处理的追问和插话 |
| 输出文本但协议仍要求继续 | 按对应的模型或执行后端信号续跑 |
| 工具已向来源会话交付最终结果 | 避免重复回复。进度提示和向其他会话发信不等同于本轮已交付 |
| 显式静默或意外空回复 | 区分主动不回复与异常中断。异常空回复可尝试一次禁用工具的收尾，保留失败信息 |
| 重复调用或用户停止 | 触发限制或取消后，记录原因，停止派发新工作 |
| 外部执行引擎接管 | 监听引擎的完成事件，长时间安静也可能仍在执行 |

## 用伪代码定位每次回跳

下例只表示控制流，省略重试、连接和存储的具体接口。工具批次内部的循环封装在 `execute_batch_at_safe_boundaries`。

```python
def run_openclaw(session, user_input):
    with session.serial_writer():
        record(user_input)
        while True:                               # 外层：追问与收尾防漏
            while True:                           # 内层：ReAct 风格循环
                check_cancel_and_limits()
                context = context_engine.assemble(history)
                output = llm(context, tools)        # R
                record(output)
                observations = execute_batch_at_safe_boundaries(output.tool_calls)  # A
                record(observations)               # O；跳过的调用也要补配对结果
                decision = settle(output, observations, steering_queue)
                if decision.hard_stop:
                    return finish_with_reason(decision)
                if decision.continue_running:
                    inject_accepted_steering()
                    continue                       # 工具结果 / 新指示 → 再推理
                break
            if accept_followup_or_final_steering():
                continue
            return finalize_delivery()
```
