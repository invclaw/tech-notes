## 比较任务结束后留下的状态

| 对比维度 | **范式 A：CLI 扩展（`examples/extensions/subagent`）** | **范式 B：p4 持久化插件（`apps/p4/plugins/subagents`）** |
|---|---|---|
| **适用场景** | 个人终端开发、快速组合侦察→规划→实现→审查流水线 | 多端常驻应用、需要跨机调度、崩溃恢复与持久对话卡片 |
| **隔离与载体** | OS 级独立子进程（`spawn("pi", ["--mode", "json", ...])`） | `pi-durable` 事务管理的独立 `Conversation` + 后台 `Carrier` |
| **调用同步性** | **同步阻塞返回**（单任务 / 并发池 / 链式全部等完返回） | 默认**异步后台**，可按需传 `wait` 等待或 `once` 用完归档 |
| **上下文继承** | 始终干净（`--no-session`，零历史包袱） | 支持 **`context: "fresh" | "fork"`**（可从父级本轮前分叉） |
| **权限与安全** | 默认仅加载用户目录代理；加载 `.pi/agents` 需项目信任确认；子进程靠 `--tools` 限权 | 按 `tools` 白名单（直连工具 + Code Mode 命名空间）细粒度裁剪 |

## 短任务如何经由 CLI 返回结果

这套扩展完整演示了如何仅靠 1 个 TypeScript 文件，把普通 CLI 组装成支持**单任务、并发池、链式流水线**的多 Agent 工具：

```mermaid
flowchart TD
    Call["模型调用 subagent 工具"] --> Mode{"根据入参互斥路由三种模式"}
    Mode -->|"单任务 { agent, task }"| Single["runSingleAgent()"]
    Mode -->|"并行 { tasks: [...] }（≤8 项）"| Par["mapWithConcurrencyLimit(并发上限 4)<br/>同时拉起多个独立 pi 子进程"]
    Mode -->|"链式 { chain: [...] }"| Chain["顺序执行每步<br/>自动把上一步输出注入 {previous}"]
    Single --> Proc["spawn pi --mode json -p --no-session<br/>注入 --model / --tools / --append-system-prompt"]
    Par --> Proc
    Chain --> Proc
    Proc --> Stream["实时解析 stdout JSONL 事件流<br/>回推工具调用进度 + Token/Cost 统计"]
    Stream --> Cap["单任务截断 ≤50KB + 总输出截头<br/>AbortSignal 传播强杀所有子进程"]
```

### 三种调用模式（最小示例）

```json
// 模式 1：单任务
{ "agent": "scout", "task": "找出所有与 OAuth 回调相关的路由和中间件" }

// 模式 2：并行探索（内置并发池，最多 8 个任务、4 个并发）
{
  "tasks": [
    { "agent": "scout", "task": "梳理模型适配层目录结构" },
    { "agent": "scout", "task": "梳理工具注册与校验链路" }
  ]
}

// 模式 3：链式流水线（{previous} 自动替换为前一步输出）
{
  "chain": [
    { "agent": "scout", "task": "定位会话压缩的全部入口文件" },
    { "agent": "planner", "task": "基于以下侦察结果给出重构计划：\n{previous}" }
  ]
}
```

### `runSingleAgent` 内部的 5 个关键工程细节

1. **进程级完全隔离**：通过 `getPiInvocation` 自动兼容 Node、Bun 与单文件编译产物，以 `--mode json -p --no-session` 拉起独立 `pi` 子进程——子进程既不污染父级 JSONL 会话树，也拥有完全干净的上下文窗口。
2. **角色模板与临时系统提示词**：从 `~/.pi/agent/agents/*.md` 发现预设角色（`scout`、`planner`、`reviewer`、`worker`），把角色正文以 `0o600` 权限写入临时文件并通过 `--append-system-prompt` 传入，结束时自动清理临时目录；同时通过 `--tools` 白名单锁死子进程能用的工具集。
3. **防项目级提示词投毒**：仓库内的 `.pi/agents/*.md` 属于不受信任的外部提示词，默认**不加载**（`agentScope: "user"`）；显式开启 `"both"` / `"project"` 且当前项目未通过信任判定时，强制弹窗要求人工确认。
4. **流式观测与中断传播**：实时读取子进程 stdout 的 JSON 事件流，把子级的工具调用、轮数、Token（含 `cacheRead`/`cacheWrite`）与费用通过 `onUpdate` 实时渲染到终端；一旦用户按 `Ctrl+C`，父级 `AbortSignal` 会立即传播终止所有在途子进程。
5. **双层输出防撑爆**：并行模式下单个任务输出硬截断在 **50KB**（`PER_TASK_OUTPUT_CAP`），最终拼回给父模型前再做一次 `truncateHead` 总量截断，同时把完整详情保留在 UI `details` 中供人展开审阅。

## 可恢复任务怎样记录进度

在 Pi 的持久化应用框架（`p4`）中，子 Agent 不再是一次性子进程，而是拥有唯一名字、可跨重启恢复的一等会话对象。所有操作统一通过单个 **`subagent`** 工具的 `action` 分发：

```mermaid
flowchart LR
    Tool["subagent(action, ...)"] --> A1["spawn<br/>单次 Durable 事务建 Anchor+Conversation+Carrier"]
    Tool --> A2["send / answer<br/>跨会话发送消息或回复子级提问"]
    Tool --> A3["configure<br/>动态调整模型 / 目录 / 工具白名单"]
    Tool --> A4["stop / list<br/>中止子级或查看会话内全部子代理与可用工具"]
```

### `spawn` 的原子事务与崩溃自愈机制

`p4` 的 `spawn` 把分布式一致性思维用到了极致，分两步落库消除半成品状态：
1. **单次 Durable 提交**：在同一个原子事务里同时创建 `Anchor`（锚点）、空闲子 `Conversation` 与挂起等待的 `Carrier`（任务投递器）；
2. **写入配置与提交任务**：随后将 `model`、`location`（可指定目标机器与目录）与 `tools` 白名单写入会话行；如果写入前发生进程崩溃，重启后 Worker 会自动清理没有配置行的孤儿 `Anchor`，写入后崩溃则由 `Carrier` 自动补交任务——实现**恰好一次准入（admitted once）**。

### 三个参数设计

| 参数 | 机制与设计意图 |
|---|---|
| **`context: "fresh" \| "fork"`** | `fresh`（默认）仅带 `task` 干净起步；`fork` 从父级**本轮开始前**的会话状态分叉，天然保留前文讨论背景 |
| **`tools` 命名空间白名单** | 可按直连工具、`codemode` 与整组命名空间精准授权；传 `[]` 时子级仅剩 `subagent` 工具——**“能说话但不能碰任何文件或命令”**，极适合纯评审/头脑风暴角色 |
| **`wait` 与 `once`** | 脚本或主代理传 `wait` 拿走结果时，该结果会被标为已投递，避免重复打扰主代理；传 `once` 则在子代理答复后**自动归档并释放其唯一名字**，防止名字空间泄漏 |
