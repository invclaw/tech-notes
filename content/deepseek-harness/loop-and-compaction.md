> [!FOCUS] 两大核心不变量
> 1. **“模型可见即已记录（Model-visible = Logged）”**：发送给大模型的每一帧历史都必须能从仅追加的 `SessionEvent` 日志通过纯函数 `deriveMessages()` 无损重建；
> 2. **三域事件解耦**：持久化回放事实、实时流程拦截、跨模块策略各自归属不同事件域，互不纠缠。

---


## 先看运行骨架：DeepSeek Harness：由事件日志驱动的 ReAct 默认实现

先用 [公共 ReAct 骨架](#/) 对齐概念：**R = 模型推理与决策，A = 宿主执行动作，O = 结果进入下一次模型上下文**。以下为架构伪代码；函数名归纳职责，省略异常重试与部分生命周期分支，不代表实际 SDK。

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


## 1. Turn 与 Step 的生命周期与三域事件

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

---

## 2. 不可变多代 JSONL 会话日志

- 物理存储采用追加式 `session.vN.jsonl[.zstd]`，支持在线压缩与多版本演进；
- **绝不原地改写旧代际文件**：当旧版本格式需要升级迁移时，系统解码校验后在旁边**排他发布新一代文件**，旧文件永不重命名或覆盖；
- **成功与失败流严格分离**：成功的 `assistant/message` 直接嵌入精确的带时间戳紧凑流；失败、重试或取消的尝试则记为 `assistant/attempt`（供遥测、排障和回放审计，但**绝不混入派生给模型的对话历史**）。

### 2.1 跨进程会话写锁（`SessionWriteLease`：“已在另一个应用中打开”）

当你在桌面端和 Web/CLI 同时打开同一个会话时，DSH 会弹出锁提示并提供「重试 / 创建聊天分叉」。它的锁**完全交由操作系统内核仲裁，刻意不设超时过期**（避免卡顿的旧进程醒来后继续追加把日志写撕裂）：

```mermaid
flowchart TD
    Open["应用尝试以写模式打开会话"] --> OS{"操作系统分支"}
    OS -->|"macOS / Linux (POSIX)"| Flock["原生 addon 对 session.lock 调非阻塞 flock(2)<br/>+ 二次校验 fd 与路径的 (ino, dev) 一致<br/>（释放锁只 close fd，永不删 lock 文件）"]
    OS -->|"Windows"| Sem["Win32 CreateSemaphoreW 命名内核信号量<br/>（不占文件句柄，不阻塞读取与删目录）"]
    Flock -->|"EAGAIN / EWOULDBLOCK"| Busy["抛出 SessionAlreadyOwnedError"]
    Sem -->|"EBUSY"| Busy
    Flock -->|"成功"| Hold["持有写租约直到关闭句柄<br/>（进程崩溃/SIGKILL 由内核自动秒放锁）"]
    Sem -->|"成功"| Hold
    Busy --> UI["UI 提示：已在另一个应用中打开"]
    UI --> R1["重试：重新尝试抢内核锁"]
    UI --> R2["创建分叉：只读拷贝前缀到新会话（不碰锁）"]
```

- **崩溃不留僵尸锁**：锁绑定在内核 fd / 信号量句柄上，进程崩溃或 `kill -9` 时内核自动关闭句柄秒放锁；
- **读操作完全无锁**：列表、搜索、回放和「创建分叉」均不碰写锁，因此即使被锁住也能随时分叉出新会话继续聊。

---

## 3. 模块化压缩家族（`packages/compaction`）

与其他框架把压缩逻辑写死在核心不同，DSH 将压缩建模为可选能力接缝（**不属于 Agent Loop 主干**），拆成 **4 个独立可插拔 Cordis 插件**，并引入了极其严谨的**日志锁 + 位置遮蔽**机制：

1. **日志级事务锁（防半成品压缩污染）**：
   - 压缩全流程由三类仅写入日志的事件括住：**先追加 `compaction/start`（加锁） → 写入 `compaction/summary` 与带 `surfaceOp: { op: 'replace', startSeq, endSeq }` 的替换检查点 → 最后才追加 `compaction/end`（解锁）**；
   - 如果压缩中途进程崩溃，日志里会留下未配对的 `compaction/start`，系统一眼识别为遗留锁而非“假装压缩成功”。
2. **先修剪再摘要，能省一次 LLM 就省一次**：
   - `compaction-basic` 在 `agent/pre-step` 响应 token 压力、在 `agent/request-error` 响应规范溢出；
   - 一旦触发，**先调用可选的 `compaction-tool-result-pruner` 修剪超大工具输出**（每条修剪记录 `originalSeq` / `replacementSeq` 与削减字符数），再用单例 `ctx.tokenMeter` 重新测量——**如果修剪完已经够用，直接推进替换代次，完全省掉一次摘要模型调用！**
3. **位置跨度遮蔽与超大单轮切分**：
   - 因为日志仅追加、旧事件永不删，摘要检查点通过 `shadowedSeqs` 精确遮蔽被替代的旧节点；
   - 边界只需保证**工具调用/结果配对平衡**（`toolPairingBalancedBefore/After`），不必卡死整个 Turn，因此一个超大轮次里已经闭合的早期步骤也可以提前压缩；
   - 默认用产生最新助手消息的路由来生成摘要，避免“首次请求就溢出的新路由”替自己做摘要失败。
4. **图片超限卸载（`compaction-image-offload`）与手动 `/compact`**：
   - 当支持图片的路由因图片超预算拒收时，按精确的 `(seq, imageIndexes)` 持久化卸载为占位文本；手动 `/compact`（`command-compact`）则作为轮次间维护与排队提示词严格串行。
