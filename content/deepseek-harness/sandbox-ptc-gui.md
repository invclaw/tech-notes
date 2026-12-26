## 逐次调用如何选择沙箱和报告失败

```mermaid
flowchart LR
    Call["每次工具/命令调用"] --> Pol["ctx.sandboxPolicy.resolve()<br/>按 Session 不可变 cwd 解析逐调用策略"]
    Pol -->|"danger-full-access"| Raw["直接 spawn 原始 argv"]
    Pol -->|"read-only / workspace-write"| Box["ctx.sandbox 包装 argv<br/>Linux: bwrap→Landlock<br/>macOS: Seatbelt<br/>Win: 原始 ACL 受限令牌"]
    Box --> Out{"stderr 正交双分类"}
    Out -->|"命中 runnerFailureRules"| Infra["上报沙箱基础设施故障"]
    Out -->|"命中 denialSignatures"| Denied["上报沙箱正常拦截<br/>（可经人工批准一次性升权重试）"]
    Out -->|"正常退出"| OK["返回结果 + 诚实标注 full / partial"]
```

`packages/sandbox` 将子进程执行限制在三档文件效果策略之下：**`read-only`（只读）**、**`workspace-write`（仅工作区与私有临时目录可写）**、**`danger-full-access`（绕过隔离）**，被策略拦截的命令支持经用户批准做**一次性升权重试**。此外还有四个非常硬核的工程细节：

1. **各平台后端选型与 Windows 特殊取舍**（可对照 [AI Agent 沙箱技术全景 → 第 2 章](#/agent-sandbox/process-and-runtime)）：
   - **Linux**：优先 **`bwrap`（Bubblewrap）**，环境不支持时回退到 **Landlock LSM**；
   - **macOS**：原生 **Seatbelt**；
   - **Windows**：专门维护 `sandbox-windows-acl`，**刻意选用原始 ACL 受限令牌（Restricted Token）而非 AppContainer**——每个存活 Session/工作区分配随机私有临时目录与专属 SID，既把写权限锁死在工作区与临时目录，又避开了 AppContainer 导致本地编译器/CLI 工具链大面积不兼容的痛点；
   - **SSH 远端沙箱（`dsh-sandbox-ssh`）**：与 SSH 文件系统及子进程提供方配套，在远端机器执行同一套文件策略。
2. **逐调用策略（Per-Call Policy）**：策略不绑死在后端实例上，而是每次调用携带——同一时刻，并发的 Bash 可跑 `read-only`，而受限子 Agent 可写自己的状态目录；获批提权重试只需用更宽的策略发一次新调用。
3. **诚实上报强制完整性（`full` vs `partial`）**：当宿主机是较老的 Landlock ABI，或 Windows ACL 存在硬链接/读取不受限缺口时，后端必须如实上报 `enforcement: "partial"`，**绝不谎称完全隔离**，要求绝对边界的调用方据此决定拒绝或向上警示。
4. **正交双分类器（`denialSignatures` vs `runnerFailureRules`）**：将“沙箱正常工作拦住了越权命令”与“沙箱 Runner 自身在执行命令前就崩溃/失败”严格区分，优先把后者作为基础设施故障上报，而非普通任务失败。
5. **清晰架构划界**：`ctx.sandbox` **仅管控与宿主机共享内核的本机子进程文件效果**（不含网络与进程可见性）；需要容器、MicroVM 或远程执行器时，直接替换上层 `ctx.fs` + `ctx.subprocess` 整个能力接缝。
