> [!FOCUS] 核心抽象
> Codex 没有把对话看成一维的“消息数组”，而是抽象出 **Thread（线程）→ Turn（回合）→ Item（结构化条目）** 三级模型，并围绕它构建了流式推理、上下文压缩、记忆摘要与扩展工具生态。


## 先看运行骨架：Codex：ReAct 内核 + Turn / Item 执行状态

先用 [公共 ReAct 骨架](#/) 对齐概念：**R = 模型推理与决策，A = 宿主执行动作，O = 结果进入下一次模型上下文**。以下为架构伪代码；函数名归纳职责，省略异常重试与部分生命周期分支，不代表实际 SDK。

```python
def run_codex(thread, user_input):
    turn = thread.start_turn(user_input)
    while not cancelled(turn):
        accept_pending_input(turn)
        context = prepare_context(thread)         # 预算、压缩与当前指令
        jobs = []
        for event in llm_stream(context, tools):   # R：一次模型请求
            record_and_publish_item(event)
            if complete_tool_call(event):
                jobs.append(dispatch_with_policy(event))  # A：审批 / 沙箱 / 执行
        observations = await_all_and_settle(jobs)
        record_tool_results(observations)         # O：下一请求可见
        if model_needs_follow_up() or has_pending_input(turn):
            continue                              # 工具 / 插话 → 再采样
        if stop_hooks_request_continuation():
            continue
        break
    finish_turn_with_actual_outcome(turn)         # 完成、失败或取消分别记录
```

**是 ReAct 风格，Thread / Turn / Item 是承载它的状态模型。** 一次 Turn 可以包含多次模型请求；流式工具调用可在完整后启动，下一次采样前需结算相应结果。`response.completed` 与用户层 Turn 完成不是同一件事。 核对依据：[Codex run_turn 源码（核对版本）](https://github.com/openai/codex/blob/8b2a4a40a9fd10b7371ceaaf4d9b3d2cdcdef4df/codex-rs/core/src/session/turn.rs)。核对日期：2026-11-29。


## 1. Thread / Turn / Item 三级领域模型

```mermaid
flowchart LR
    T["Thread（持久化线程）<br/>可暂停 / 恢复 / 分叉 / 回滚<br/>绑定工作区与账号归属"] --> U1["Turn 1（单次执行回合）<br/>支持运行中 turn/steer 插话<br/>以原生 turn/completed 终结"]
    T --> U2["Turn 2 ..."]
    U1 --> I1["Item：用户消息 / 推理过程"]
    U1 --> I2["Item：命令执行 / 审批请求"]
    U1 --> I3["Item：文件补丁 / MCP 调用"]
    U1 --> I4["Item：最终答复"]
```

- **Thread（线程）**：长期持久化的对话与工作上下文单元（底层由 Rollout 日志与本地状态库共同支撑）。支持**按账号隔离历史**（切换登录账号不串历史）、**分叉（Fork）**出新线程做方案对比、以及**回滚（Revert）**到早期检查点。
- **Turn（回合）**：一次从用户输入触发到模型彻底完成任务（`turn/completed`）的完整执行周期。回合运行中支持通过 **`turn/steer`** 动态注入用户新指示，由 Codex 自身调度器在安全模型边界消化，而不必粗暴中断任务。
- **Item（条目）**：把工具调用、命令流式输出、人工审批弹窗、代码补丁全部建模为带唯一 ID 和生命周期的一等公民，UI 与第三方客户端只需订阅 Item 增量事件即可精准渲染。

---

## 2. 上下文管理与双轨压缩（Local vs Remote Compaction）

Coding Agent 动辄连续读几十个文件、跑十几轮测试，上下文很快撞上限。Codex 在上下文管理上体现了高度工程化的设计：

1. **预算化裁剪**：压缩时按 token 预算精细控制**保留的关键工具输出**、**多模态媒体预算**与**挂起中的用户输入**，避免把刚刚报错的测试日志一刀切压缩丢掉。
2. **双轨压缩能力**：既支持本地模型侧摘要压缩，也原生支持基于 [OpenAI Responses 协议](#/llm-protocols/openai-responses) 的 **Remote Compaction（远端压缩与状态检查点）**，在长程 Coding 任务中降低客户端带宽与重传成本（详见子页 [2.1 上下文压缩机制深度解析](#/codex/core/compaction)）。
3. **线程级记忆摘要**：每个已加载的线程可以维护结构化的**线程记忆摘要**，供跨轮回溯或客户端读取，且遵循线程级配置开关与版本隔离。

---

## 3. 工具与扩展生态设计

Codex 并没有把一切都塞进通用 Bash 命令里，而是按高频工程场景做了一套高信噪比的工具分层：

- **专用补丁编辑（`apply_patch`）**：用结构化 diff 补丁代替整文件重写，大幅降低长文件修改时的 token 消耗与幻觉破坏率；
- **代码执行模式（`code_mode`）**：允许模型在受限运行时内编写并执行紧凑脚本编排多步操作，减少“每查一步来回一轮 LLM”的往返开销；
- **标准生态接入**：原生内置 **MCP 客户端**（统一挂载外部工具与数据源）、**`AGENTS.md` 分层指令加载**（按目录层级自动发现仓库规范）、**Skills 技能包**、**Hooks 生命周期钩子**以及 **插件宿主（Plugin Host）**。
- **多 Agent 线程树协作**：原生支持将子 Agent 建模为独立 `CodexThread` 并通过 V1/V2 多代理工具面（`spawn_agent` / `send_message` / `followup_task` / `wait_agent` 等）协同，详见子页 [2.2 子 Agent 线程树与多代理工具（V1/V2）](#/codex/core/subagents)。
