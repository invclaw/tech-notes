## Exec Server 如何承接进程和文件操作

很多人误以为 `app-server` 和 `exec-server` 是平级互调的两个服务，实际上它们是**以 `Codex Core` 为大脑的一上一下两层边界**：

```mermaid
flowchart LR
    UI["前端（TUI / IDE / 桌面 / OpenClaw）"] <-->|"① App-Server JSON-RPC<br/>Thread / Turn / Item / 审批"| App["App-Server + Codex Core<br/>（控制面与大脑：推理/策略/多端同步）"]
    App --> Env["Environment 统一执行抽象"]
    Env -->|"本地模式（进程内零 RPC）"| Local["LocalProcess + LocalFS<br/>• 三端原生进程沙箱<br/>• no_follow 防软链<br/>• Shell 快照复用"]
    Env <-->|"② Exec-Server JSON-RPC<br/>Stdio / Direct WS / Noise Relay"| Remote["codex-exec-server（远端/隔离二进制）<br/>• 不懂 LLM，只管 PTY/FS/HTTP<br/>• RequestLanes 双车道防饿死"]
```

### 控制面 vs 执行面职责划界

| 对比维度 | **`app-server`（控制面 · 面向人类与前端）** | **`exec-server`（执行面 · 面向 OS 与目标机器）** |
|---|---|---|
| **服务对象** | TUI、IDE 插件、桌面 App、第三方控制面 | **仅由 Codex Core**（经 `Environment` / `ExecServerClient`）调用 |
| **核心对象** | `Thread` / `Turn` / `Item`、审批流、记忆与账号历史 | `ProcessId`（PTY）、防软链文件句柄、`Environment` 能力发现、`HTTP` 代理 |
| **是否感知 LLM** | **是**（承载推理循环、压缩、多 Agent 与审批重放） | **完全不感知**（仅将 `threadId`/`toolCallId` 注入环境变量 `CODEX_THREAD_ID`/`CODEX_TOOL_CALL_ID` 做关联，不做鉴权） |

### 通信通道、JSON-RPC 方法面与双车道防饿死

在本地同机场景，Core 进程内直调 `LocalProcess` / `LocalFileSystem`（零序列化开销）；跨进程或跨机器时，`ExecServerClient` 通过 **Stdio 子进程（`--listen stdio`）**、**直连 WebSocket** 或 **Noise 端到端加密 Relay 中继** 与远端 `codex-exec-server` 走双向 JSON-RPC 2.0 通信：

| 方法类别 | Core → Exec-Server（请求） | Exec-Server → Core（流式通知） |
|---|---|---|
| **握手与发现** | `initialize`、`initialized`、`environment/info`、`environment/status`、`capabilityRoots/discoverV1` | — |
| **PTY 进程控制** | `process/start`、`process/write`、`process/read`、`process/signal`、`process/terminate` | `process/output`、`process/exited`、`process/closed` |
| **防软链文件系统** | `fs/readFile`、`fs/writeFile`、`fs/open` / `readBlock` / `writeBlock` / `close`、`fs/createDirectory`、`fs/canonicalize`、`fs/walk`、`fs/watchMissing` 等 | `fs/missingChanged` |
| **出站网络代理** | `http/request` | `http/request/bodyDelta` |

此外，`exec-server` 还内置了四项关键工程保障：
1. **双车道并发调度防饿死（`RequestLanes`）**：将 `ordinary`（文件读写/启动）与 `control`（`process/write`、`process/signal`、`process/terminate`）拆进两套独立信号量，确保大文件传输占满普通车道时，用户的“强杀进程”指令仍能瞬间抢占执行，同时按目标维护 `last_write` 保序；
2. **Shell 环境快照复用（Shell Snapshot）**：缓存本机复杂 `PATH` 与初始化环境，避免每条命令重新加载 `.zshrc`，显著提速；
3. **防软链逃逸（`no_follow`）**：逐段不跟随符号链接校验物理路径，严格阻断借软链跳出授权工作区；
4. **连接韧性**：自带 WebSocket Pong 看门狗、退避重连与入站请求限流，防止单次远端卡死拖垮整个会话（执行面解耦思路可对比 [DeepSeek Harness 的 `ctx.fs` / `ctx.subprocess` 能力接缝](#/deepseek-harness/overview/cordis-plugin-kernel)）。
