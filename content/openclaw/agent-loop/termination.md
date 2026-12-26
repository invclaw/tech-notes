## 循环层次与退出信号

工具批次、模型推理和整次运行具有独立的完成条件。宿主在运行结束前校验结果交付状态和已接纳的在途输入。

![OpenClaw Agent Loop 三层嵌套循环架构](./assets/openclaw-agent-loop.svg)

## 终止与续跑分支

| 情形 | 调度动作 |
|---|---|
| 给出正常答复 | 停止当前推理，核对待处理的追问和插话 |
| 输出文本但协议仍要求继续 | 按对应的模型或执行后端信号续跑 |
| 工具已向来源会话交付最终结果 | 避免重复回复。进度提示和向其他会话发信不等同于本轮已交付 |
| 显式静默或意外空回复 | 区分主动不回复与异常中断。异常空回复可尝试一次禁用工具的收尾，保留失败信息 |
| 重复调用或用户停止 | 触发限制或取消后，记录原因，停止派发新工作 |
| 外部执行引擎接管 | 监听引擎的完成事件，长时间安静也可能仍在执行 |

## 执行循环伪代码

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
