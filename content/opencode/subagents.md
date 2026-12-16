> [!FOCUS] 核心设计思想
> OpenCode 走的是**极简统一工具面 + 同构后台会话**路线：没有把创建、追问、切换拆成一堆函数，而是把一切收口到单一 **`subagent`** 工具；底层把子 Agent 建模为带 `parentID` 的普通 SQLite `Session` + Effect-TS `SubagentJob`，完成后通过合成消息 `<background-result>` **按响父会话门铃（Doorbell）**唤醒主循环。

![五大主流 Agent 子 Agent 架构全景](./assets/subagent-architectures.svg)

---

## 1. 全链路架构：无竞态启动与门铃回投

OpenCode 的子 Agent 永远在后台运行，与 [单 Fiber 门铃协调器](#/opencode/loop-and-compaction) 深度咬合，解决两大工程难题：**启动竞态（子级还没登记 Job 就先跑完）**与**进程崩溃丢子任务**：

```mermaid
sequenceDiagram
    participant P as 父 Session（单 Fiber）
    participant T as subagent 工具执行器
    participant DB as SQLite Session + Job
    participant C as 子 Session（parentID=父）

    P->>T: subagent(agent, description, prompt, sessionID?)
    T->>DB: 1. 沿 parentID 校验深度（默认上限 2）+ 通配符权限断言
    T->>DB: 2. 新建 Child Session（或复用已有 sessionID）
    T->>DB: 3. sessions.prompt(text, resume: false) 仅落盘不唤醒
    Note over T,DB: 关键防竞态：先写消息再由 Job 接管启动，杜绝结果早于边界到达
    T->>C: 4. SubagentJob.start(recovery) 注册 Job 并 resume 执行
    T-->>P: 5. 立即返回 { sessionID, status: "running" }
    C->>C: 后台独立执行 ReAct 循环
    C-->>DB: 6. 子级进入 idle / error / cancelled
    DB->>P: 7. SubagentCompletion.deliver() 注入 background-result 合成消息
    DB->>P: 8. 按响父会话 Doorbell 门铃，唤醒父 Fiber 汇总交付
```

---

## 2. 核心函数底层原理逐一拆解

### 2.1 `subagent` 工具：一个函数同时完成「新建、追问、切角色与改模型」

**最小调用示例（新建 vs 追问）**：
```json
// 1) 新建子 Agent（干净上下文，需一次写清全部背景）
{
  "agent": "general",
  "description": "排查鉴权中间件空指针",
  "prompt": "检索 packages/core/src 下所有鉴权中间件，定位 token 过期时抛出空指针的根因并给出修复建议。"
}

// 2) 向运行中或已结束的子 Agent 追问 / 改向（复用同一个工具）
{
  "agent": "general",
  "description": "补充单测验证方案",
  "sessionID": "ses_01JXYZ...",
  "prompt": "顺便列出需要补充的边界测试用例，不要改动业务文件。"
}
```

**内部 6 步准入与派发机制**：
1. **防无限递归（`SubagentDepth.reached`）**：从父 Session 沿 `parentID` 链逐级向上回溯计数，达到配置上限 `experimental.subagent_depth`（**默认 `2`**）时直接返回 `ToolFailure` 拒绝派生。
2. **角色与权限双校验**：
   - 禁止将 `agent.mode === "primary"` 的主角色（如 `build` / `plan`）当作子 Agent 启动，防止职责越界；
   - 调用统一权限引擎 `permission.assert({ action: "subagent", resources: [agent.id] })`，支持对特定子角色单独配置 `allow` / `ask` / `deny`。
3. **动态工具描述注入（Context Hook）**：OpenCode 通过 `ctx.session.hook("context" | "compaction" | "generate")` 在每次装配上下文时，动态扫描所有非 `primary`、非 `hidden` 且未被当前角色 `deny` 的可用子 Agent，将其列表拼接到 `subagent` 工具的 `description` 末尾，让模型实时知道“能喊谁干活”。
4. **新建与追问（`sessionID` 复用）的分流**：
   - 校验目标 `existing.parentID === context.sessionID`（严禁越权向非直系子会话发消息）；
   - 如果追问时传入了不同的 `agent` 或 `model`，支持**原地热切换子会话的角色与模型**（优先级：`显式 model 参数 > 目标角色配置 model > 继承父会话 model`）；
   - **剥离持久化推理变体**：如果父会话使用的是 OpenAI `persistent` 推理变体，子会话在继承模型时会刻意剥离该变体，确保子对话完全独立不串状态。
5. **无竞态启动（`resume: false` + `SubagentJob.start`）**：
   - 如果目标子会话当前**不在运行**，先调用 `sessions.prompt({ ..., resume: false })` 把任务文本写入子收件箱但**暂不唤醒**；随后由 `SubagentJob.start(recovery)` 先落库登记 Job 边界，再由 Job 内部调用 `execution.resume(id)` 真正启动执行——彻底杜绝“子级瞬间跑完、Job 还没登记导致完成报告丢失”的竞态；
   - 如果目标子会话**正在运行**，则不传 `resume: false`，新 `prompt` 直接汇入其运行中的收件箱成为中途追问/纠偏。
6. **立即返回与防轮询契约**：函数同步返回 `backgroundResult(sessionID)`，在文本中明确指示模型**严禁 `sleep`、轮询或主动查进度**——要么并行干其他不冲突的活，要么直接简短告知用户并结束当前回复，或在开启 `wait` 工具时调用 `wait` 挂起。

---

### 2.2 `SubagentJob.start` 与 `rehydrate`：挂起保活、级联取消与崩溃恢复

OpenCode 没有把子 Agent 当成内存里的裸 Promise，而是纳入持久化的后台 `Job` 生命周期：

- **`awaitHeld` 跨轮保活**：子 Agent 完成一轮后进入 idle，其对应的 `SubagentJob` 会通过 `jobs.awaitHeld(id)` 保持登记态，直到完成报告被确认或任务被显式取消，确保多轮追问期间状态连贯。
- **级联取消（`interruptOnCancel` + `cancelHook`）**：
  - 若子级正在运行，中断 Fiber 时自动触发 `execution.interrupt(id)`；
  - 若子级已处于 idle 挂起态，`cancelHook` 会通过 `stopTree(id)` 级联终止其下所有子后台任务，并根据取消发起方区分“用户/父级主动取消（生成取消报告）”与“系统清理静默取消（不发报告）”。
- **进程重启续跑（`rehydrate`）**：配合 SQLite 的 Write-Ahead Claim，服务崩溃或重启后扫描未认领的子任务记录，通过 `SubagentJob.rehydrate()` 复用原有的 `notificationID` 恢复为 held 任务并续跑，避免子任务变成“僵尸孤儿”。

---

### 2.3 `SubagentCompletion.deliver`：合成消息回投与未完后台清单

当子 Agent 到达终态或每轮进入 idle 时，`SubagentCompletion.deliver()` 负责把结果无损交还给父会话：

1. **提取与状态收敛**：汇总子级 assistant 文本块（无文本时回落为 `Subagent completed without a text response.`）；若失败或被取消则提取错误信息。
2. **附带未完成子后台清单（`formatBody`）**：在非 `subagent_join` 模式下，如果子 Agent 自己还留下了正在跑的后台任务（如后台 `shell`、Code Mode 脚本、图片/视频生成或孙子 `subagent`），会在报告正文后自动追加 `Background work still running:` 列表，并保持状态为 `running`，防止父 Agent 误判“全部干完了”。
3. **合成消息落盘并敲响门铃**：以 `sessions.synthetic()` 将 `<background-result kind="subagent">` 写入 `recovery.parentSessionID`，通过父会话的 Doorbell 机制安全唤醒父 Fiber 处理结果。

---

## 3. 设计取舍小结

| 设计点 | OpenCode 的选择 | 带来的收益与代价 |
|---|---|---|
| **工具数量** | 仅暴露 1 个 `subagent` 工具（+ 可选 `wait`） | 模型心智负担最低、Schema Token 最省；追问与创建零割裂 |
| **上下文模式** | 始终干净新会话（不支持 `fork`） | 隔离最干净、避免父会话脏上下文污染，但父级需在 `prompt` 中把背景交代完整 |
| **持久化韧性** | SQLite Session + Job `rehydrate` | 进程重启或断连后不丢子任务状态，天然支持 TUI/Web 多端实时查看子会话树 |

> [!NOTE] 横向延伸阅读
> - 对比显式 `sessions_yield` 让权与 `fork` 降级 → [OpenClaw 子 Agent 与 Yield 交接](#/openclaw/sessions-and-agents/subagents)
> - 对比 V2 邮箱分离与默认全历史 Fork → [Codex 子 Agent 与多代理工具（V1/V2）](#/codex/core/subagents)
> - 对比极简扩展子进程与 Durable 插件 → [Pi 子 Agent 双范式](#/pi/extensions-and-isolation/subagents)
> - 对比多后端能力接缝与树形控制四件套 → [DeepSeek Harness 子 Agent 与控制工具](#/deepseek-harness/sandbox-ptc-gui/subagents)
