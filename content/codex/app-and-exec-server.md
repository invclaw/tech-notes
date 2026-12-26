## App Server 如何同步客户端状态

如果 IDE 插件、桌面 App 和第三方宿主（如 OpenClaw）各自去解析 CLI 的标准输出文本，很快就会陷入格式脆弱、断线丢状态、审批卡死的泥潭。

Codex 把核心引擎封装为常驻/可拉起的 **`app-server`（JSON-RPC 协议）**，带来四项关键架构能力：
1. **统一多端状态视图**：线程列表、流式搜索（支持中途取消）、分组移动、已读回执全部由服务端广播同步，多个前端视图天然一致；
2. **断线重连后的审批重放（Approval Replay）**：当命令触发高敏人工审批时，服务端发出带唯一 `approvalId` 的审批请求；如果客户端中途断线重连，有能力处理审批的客户端会自动收到未决审批重放；若当前没有任何具备审批能力的客户端在线，服务端会**保守拒绝执行**，绝不静默放行；
3. **能力协商与实验特性隔离**：客户端在握手初始化时声明自己支持的能力（如是否能响应强制人工命令检查点），服务端按能力精准路由请求；
4. **优雅关停准入保护**：服务进入关闭流程时，立即以明确错误码拒绝新任务准入，让正在收尾的回合安全落盘。

### 跨应用线程写锁（为什么会提示“已在另一个应用中打开”？）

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
  - **删文件必须拿排他锁**：确保不会出现“进程 A 刚打开锁文件准备加锁，进程 B 恰好把它 `unlink` 删掉导致两人锁到不同 inode”的经典 POSIX 竞态（可对比 [DeepSeek Harness 永不删锁文件 + inode 二次校验](#/deepseek-harness/loop-and-compaction/log) 的另一种解法）；
- **兼容 Windows**：清理时刻意先 `drop(file)` 关闭句柄再 `remove_file`，避免 Windows 文件句柄占用导致删除失败。

## 命令在哪里启动？

应用服务把请求组织成线程和回合。执行端需要的是工作目录、参数、标准输入输出和退出状态。在排查远程执行时，先判断界面是否已收到工具调用，再查进程是否真的启动。详见 [Exec Server](#/codex/services/exec)。
