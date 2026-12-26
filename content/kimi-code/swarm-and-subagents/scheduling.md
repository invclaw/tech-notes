## 从用户授权到一批任务完成

### 强用户门控与独响应约束（`AgentSwarmService`）
- **绝不允许模型擅自开启高耗电 Swarm**：`AgentSwarmService.enter('tool')` 在代码中直接抛出校验错误。用户输入 `/swarm` 为常驻开启，输入 `/swarm <任务>` 则以 `trigger = 'task'` 启动并在**当前回合结束（`onCoreTurnLifecycle.onEnded`）时自动关闭**。
- **防审批刷屏**：若当前处于 `manual` 手动审批模式，TUI 在启动 Swarm 前会弹出专门的权限切换引导框（建议切为 `auto` 或 `yolo`），避免上百个并发子 Agent 卡死人工审批。
- **Loop Hook 单响应独占**：在主循环注册 `tool.batch-starting` 钩子，只要一次模型响应包含 `AgentSwarm` 且同时混有其他工具（或包含多个 `AgentSwarm`），直接在执行前拦截并提示模型串行调用或合并为单个 Swarm。

### `AgentSwarm` 工具契约与前置硬校验

```json
{
  "description": "审计核心鉴权与路由文件的空指针风险",
  "subagent_type": "explore",
  "prompt_template": "审查 {{item}} 中的边界空指针与未捕获异常，给出行号与修复建议。",
  "items": ["src/auth.ts", "src/session.ts", "src/router.ts"],
  "resume_agent_ids": {
    "ag_prev_timeout_01": "continue"
  },
  "model": "fast-subagent"
}
```

启动任何子 Agent 前，工具执行 4 项原子校验（一处不合全批拒启）：
1. 未传 `resume_agent_ids` 时，`items` 必须 **≥ 2**（单任务退回普通 `Agent`）；
2. `items` + `resume_agent_ids` 总数 **≤ 128**；
3. `prompt_template` 必须含精确占位符 **`{{item}}`**，且展开后的所有 prompt **严格去重**；
4. 仅 `resume` 无新 `items` 时禁止传 `model`（恢复的子 Agent 沿用其原模型与原类型）。

执行时 `resume_agent_ids` 优先于新建 `items` 启动；每个成员默认超时 **2 小时**（`KIMI_CODE_SWARM_TIMEOUT_MS`，设为 `0` 不限时）。全批收敛后输出统一 XML `<agent_swarm_result>`——**只要存在任意 `failed` / `aborted` 或异常 `stop_reason`，自动追加 `<resume_hint>`**，引导主 Agent 下一轮仅续跑掉队成员。

### 底座：`AgentRunBatch` 阶梯启停与自适应 429 拥塞控制

为防止 128 个并发子 Agent 瞬间打爆推理服务配额，Kimi Code 在 `agentRunBatch.ts` 中实现了一套**类 TCP AIMD（乘性/步进减、稳态加性增）拥塞控制调度器**：

```mermaid
flowchart TD
    Start["批量任务进入 pending 队列（≤128）"] --> Normal["正常发车模式<br/>先立即放行前 5 个，之后每 700ms 匀速发车 1 个"]
    Normal -->|"成员触发 429 Rate Limit<br/>（且非全场最后 1 个未完任务）"| Suspend["发出 subagent.suspended<br/>原地挂起插回队头，保留原 agentId"]
    Suspend --> RL["进入 rateLimitMode<br/>初始容量 = max(1, 已成功数) - 1<br/>单任务指数退避 3000ms × 2^(n-1)"]
    RL -->|"持续遇 429"| Shrink["每 2000ms 最多再缩容 -1（保底 1）<br/>若首响前即限流则全局间隔翻倍"]
    RL -->|"有成员顺利 onReady 就绪"| Reset["全局发车间隔重置回 3000ms"]
    Reset --> Wait3m{"平稳运行满 3 分钟<br/>无新 429？"}
    Wait3m -->|"是"| Grow["rateLimitCapacity += 1<br/>缓慢探顶恢复并发"]
    Wait3m -->|"否"| RL
```
