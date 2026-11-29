# Tech Notes · 体系化技术知识库

这里是用于**持续沉淀项目源码理解与核心技术细节**的公开知识站点。每一个项目都会经历「初步建立全局认知 → 反复沟通关键细节与纠偏 → 体系化图文整理 → 公网公开持续迭代」的闭环。

![技术知识体系化沉淀工作流](./assets/workflow-arch.svg)

> [!FOCUS] 知识沉淀原则
> 原始仓库或知识初稿往往信息密度高、上下文隐含多；**我们反复讨论、追问和纠偏的技术细节，才是真正的核心重点**。每个项目都会围绕这些重点构建清晰的架构图、流程图、代码对照与结论卡片，而不是简单堆砌源码摘要。

## 先看骨架：这些 Agent 都是 ReAct 吗？

**本文中的五个默认工具执行引擎，都可以按 ReAct 风格的“模型决策 → 行动 → 观察 → 再决策”理解。** 这是控制流抽象，不代表都采用原论文的提示模板，也不是前端 React。原始 ReAct 将推理轨迹和环境动作交替组织；现代工具调用可把动作编码成结构化调用，推理本身未必对用户可见。[ReAct 原论文](https://arxiv.org/abs/2210.03629)

```mermaid
flowchart LR
    U["用户任务"] --> C["宿主装配上下文"]
    C --> R["R · 模型推理与决策"]
    R -->|"请求工具"| A["A · 宿主校验、授权并执行"]
    A --> O["O · 将结果写回历史"]
    O --> C
    R -->|"候选最终回答"| F["宿主检查是否仍有工作"]
    F -->|"工具已结算、无续跑要求"| E["结束本轮"]
    F -->|"还有插话或续跑工作"| C
```

### 最小公共骨架（教学伪代码）

```python
def run_agent(user_input):
    history = [user_input]
    while within_budget() and not cancelled():
        context = prepare_context(history)        # 宿主：裁剪、压缩、指令
        output = llm(context, tools)               # R：模型决定答复还是行动
        history.append(output)
        if output.tool_calls:
            observations = execute_tools_with_policy(output.tool_calls)  # A
            history.extend(observations)          # O：下次模型会看到结果
            continue                              # 核心回边：结果 → 再调模型
        if host_accepts_finish(output):
            return output.text
        history.extend(host_continuation_input()) # 例如运行中接纳的新指示
    return stop_with_reason()                     # 预算或取消，不伪装成功
```

`llm()` 是一次模型请求，**不是整个 Agent**；通常无需在代码里另调一次 `think()` 再调 `act()`。`host_accepts_finish` 等名字是说明职责的占位符，不是共同 SDK 字段。工具并发、日志和状态事件在此省略；一次流式模型请求也可能与工具执行交叠。

### 五个实现：相同内核，不同宿主

| Agent | 最里面的循环 | 在循环外或边界上加了什么 | 看它的伪代码 |
|---|---|---|---|
| OpenClaw | 模型 ↔ 工具结果 | Session 串行、插话、追问、最终交付判定 | [核心循环页](#/openclaw/agent-loop) |
| Codex | 采样 ↔ 工具与续跑 | Thread / Turn / Item、审批沙箱、压缩与 Stop Hooks | [核心循环页](#/codex/core-and-loop) |
| OpenCode | Session 中的模型 Step ↔ 工具 | 单执行者门铃、持久输入认领与调度恢复 | [核心循环页](#/opencode/loop-and-compaction) |
| Pi | 模型 ↔ 工具与 Steering | Follow-up 外循环；Coding Agent 层负责会话树与压缩 | [核心循环页](#/pi/loop-and-compaction) |
| DeepSeek Harness | Step 中模型 ↔ 工具批次 | 从日志派生上下文；循环和拦截能力都可替换 | [核心循环页](#/deepseek-harness/loop-and-compaction) |

“有计划工具”“支持子 Agent”“用了事件驱动”并不自动改变这条内层回边：计划和子任务结果仍可通过工具反馈回来。但 Agent 也可以采用固定工作流、独立规划器或其他执行策略，所以不能把所有 Agent 都定义成 ReAct。各页展示的是默认执行路径的架构归纳，省略异常重试细节，不是源码逐行翻译。
