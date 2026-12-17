> [!FOCUS] 架构亮点
> 很多开源 Coding Agent 只有一层“CLI 进程”；Codex 却专门拆出了 **`app-server`（控制面服务协议）** 与 **`exec-server`（执行面服务抽象）** 两层独立边界——这是它能同时支撑终端、IDE、桌面端和远端执行的根本原因。

## 1. 为什么要有 `app-server`？

如果 IDE 插件、桌面 App 和第三方宿主（如 OpenClaw）各自去解析 CLI 的标准输出文本，很快就会陷入格式脆弱、断线丢状态、审批卡死的泥潭。

Codex 把核心引擎封装为常驻/可拉起的 **`app-server`（JSON-RPC 协议）**，带来四项关键架构能力：
1. **统一多端状态视图**：线程列表、流式搜索（支持中途取消）、分组移动、已读回执全部由服务端广播同步，多个前端视图天然一致；
2. **断线重连后的审批重放（Approval Replay）**：当命令触发高敏人工审批时，服务端发出带唯一 `approvalId` 的审批请求；如果客户端中途断线重连，有能力处理审批的客户端会自动收到未决审批重放；若当前没有任何具备审批能力的客户端在线，服务端会**保守拒绝执行**，绝不静默放行；
3. **能力协商与实验特性隔离**：客户端在握手初始化时声明自己支持的能力（如是否能响应强制人工命令检查点），服务端按能力精准路由请求；
4. **优雅关停准入保护**：服务进入关闭流程时，立即以明确错误码拒绝新任务准入，让正在收尾的回合安全落盘。

### 1.1 跨应用线程写锁（为什么会提示“已在另一个应用中打开”？）

当你在 **Codex 桌面端** 与 **Codex CLI / IDE 插件** 同时打开同一个本地线程时，界面会提示「🔒 已在另一个应用中打开（重试 / 创建聊天分叉）」。

底层由 `WriterLockCoordinator`（`codex-rs/rollout/src/writer_lock.rs`）用**「两级 OS 文件锁」**实现，极其巧妙地解决了“多线程并发加锁”与“删锁文件竞态”的经典难题：

```mermaid
flowchart TD
    Req["应用尝试打开线程写入（thread_id）"] --> Coord["1. 先对 .coordination.lock 拿共享锁<br/>（不同线程可并发打开，但阻止此时有人删文件）"]
    Coord --> TLock["2. 对 &lt;thread_id&gt;.lock 调非阻塞排他锁 try_lock()"]
    TLock -->|"成功"| Own["持有 WriterLockGuard<br/>（进程崩溃由内核自动回收释放）"]
    TLock -->|"WouldBlock<br/>另一应用已持有"| UI["UI 提示：已在另一个应用中打开"]
    UI --> R1["重试：等那边关闭释放后重新 try_lock()"]
    UI --> R2["创建聊天分叉：只读历史生成新 thread_id<br/>抢全新 &lt;new_id&gt;.lock，互不冲突"]
    Own -->|"关闭会话 Drop"| Clean["尝试非阻塞抢 .coordination.lock 排他锁<br/>抢到才先关句柄再删文件；抢不到直接放锁留待后续清扫"]
```

- **统一锁目录**：所有锁文件集中在 `~/.codex/thread-writer-locks/` 下，全局协调锁 `.coordination.lock` + 每线程 `<thread_id>.lock`；
- **为什么需要外层 `.coordination.lock` 读写锁？**
  - **加锁拿共享锁**：A、B 两个不同线程可以同时打开各自锁文件互不阻塞；
  - **删文件必须拿排他锁**：确保不会出现“进程 A 刚打开锁文件准备加锁，进程 B 恰好把它 `unlink` 删掉导致两人锁到不同 inode”的经典 POSIX 竞态（可对比 [DeepSeek Harness 永不删锁文件 + inode 二次校验](#/deepseek-harness/loop-and-compaction) 的另一种解法）；
- **兼容 Windows**：清理时刻意先 `drop(file)` 关闭句柄再 `remove_file`，避免 Windows 文件句柄占用导致删除失败。

---

## 2. `exec-server`：把“执行环境”彻底从 Agent 逻辑里抽离

很多人误以为 `app-server` 和 `exec-server` 是平级互调的两个服务，实际上它们是**以 `Codex Core` 为大脑的一上一下两层边界**：

```mermaid
flowchart LR
    UI["前端（TUI / IDE / 桌面 / OpenClaw）"] <-->|"① App-Server JSON-RPC<br/>Thread / Turn / Item / 审批"| App["App-Server + Codex Core<br/>（控制面与大脑：推理/策略/多端同步）"]
    App --> Env["Environment 统一执行抽象"]
    Env -->|"本地模式（进程内零 RPC）"| Local["LocalProcess + LocalFS<br/>• 三端原生进程沙箱<br/>• no_follow 防软链<br/>• Shell 快照复用"]
    Env <-->|"② Exec-Server JSON-RPC<br/>Stdio / Direct WS / Noise Relay"| Remote["codex-exec-server（远端/隔离二进制）<br/>• 不懂 LLM，只管 PTY/FS/HTTP<br/>• RequestLanes 双车道防饿死"]
```

### 2.1 控制面 vs 执行面职责划界

| 对比维度 | **`app-server`（控制面 · 面向人类与前端）** | **`exec-server`（执行面 · 面向 OS 与目标机器）** |
|---|---|---|
| **服务对象** | TUI、IDE 插件、桌面 App、第三方控制面 | **仅由 Codex Core**（经 `Environment` / `ExecServerClient`）调用 |
| **核心对象** | `Thread` / `Turn` / `Item`、审批流、记忆与账号历史 | `ProcessId`（PTY）、防软链文件句柄、`Environment` 能力发现、`HTTP` 代理 |
| **是否感知 LLM** | **是**（承载推理循环、压缩、多 Agent 与审批重放） | **完全不感知**（仅将 `threadId`/`toolCallId` 注入环境变量 `CODEX_THREAD_ID`/`CODEX_TOOL_CALL_ID` 做关联，不做鉴权） |

### 2.2 通信通道、JSON-RPC 方法面与双车道防饿死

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
