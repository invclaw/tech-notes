同一条 `npm test`，在个人项目和陌生人提交的拉取请求里，信任条件不同。先列出测试能读到的密钥、能改动的文件和能访问的服务，再决定允许它接触多少宿主资源。

![AI Agent 沙箱五级隔离谱系](./assets/sandbox-spectrum.svg)

## 需要隔离的是进程、用户空间还是内核

下表按隔离机制归类。启动耗时是量级示意，会受镜像缓存、硬件和就绪口径影响。层级号也无法单独预测安全性。

| 隔离层级 | 代表技术 | 是否共享宿主机内核 | 启动耗时 | 可用命令与限制 | 典型产品 / 场景 |
|---|---|---|---|---|---|
| **L1 · 语言/运行时级** | WASM、QuickJS、V8 Isolate、Pyodide | 共享（甚至共享进程） | 微秒～几毫秒 | 不能（仅限该语言/沙箱 API） | 插件脚本、纯计算代码解释器、Code Mode |
| **L2 · OS 进程级** | macOS Seatbelt、Linux `bwrap` + Landlock / Seccomp | 共享内核与用户态 | 几毫秒～几十毫秒 | 能（直接复用本机全部工具链） | **OpenAI Codex**、**Claude Code**（单人本机写代码） |
| **L3 · 标准容器级** | Docker、Podman、[Incus 系统容器](#/agent-sandbox/container-and-gvisor/incus) | 共享宿主机内核，独立用户态 | 百毫秒～1 秒 | 能（依赖容器镜像内工具） | **OpenClaw 默认沙箱**、多渠道个人/团队控制面 |
| **L4 · 强化容器级** | gVisor（用户态内核）、Kata Containers | gVisor 拦截系统调用；Kata 独立内核 | 数百毫秒～2 秒 | 能（gVisor 少数偏门 syscall 不兼容） | K8s 多租户 Agent 集群、半信任代码执行 |
| **L5 · MicroVM / 云端沙箱** | Firecracker、Cloud Hypervisor、Apple Virtualization | **完全独立内核（硬件虚拟化）** | 快照恢复百毫秒；冷启秒级 | 能（完整独立 OS） | **E2B**、**Modal**、**Daytona / Crabbox**（云端多租户 SaaS） |

## 按信任程度和工作负载选方案

| 你的业务场景 | 推荐沙箱层级 | 典型选型 | 核心理由 |
|---|---|---|---|
| **单人本机 Coding Assistant** | **L2 · OS 进程级** | macOS Seatbelt / Linux `bwrap` + Landlock | 毫秒级启动、零镜像维护、无缝复用本机编译器和依赖 |
| **个人 / 小团队 7×24 多渠道 AI 控制面** | **L3 · 标准容器级** | Docker / Podman + 断网/只读根/剥离能力 | 跨平台一致、可隔离群聊与访客、支持独立沙箱浏览器、零云费用 |
| **本机不想装 Docker，但控制面留本地** | **L5 · 云端租约机** | Crabbox（Daytona）/ OpenShell 远端 | 控制面与凭据留本机，不可信执行全甩给用完即弃的云机器 |
| **公网多租户 Agent SaaS 平台** | **L4 强化容器 / L5 MicroVM** | **E2B** / Firecracker / Modal / Kata | 面对完全不可信的陌生用户代码，必须守住独立内核硬隔离底线 |
| **纯脚本 / 数据处理 / 插件扩展** | **L1 · 语言运行时** | WASM / QuickJS / V8 Isolate | 微秒级启动、极低内存、能力白名单精确可控 |

## 宿主如何把一次命令送进沙箱

不管底层是本机子进程、Docker 容器还是云端 MicroVM，对大模型来说看到的都是同一套工具语义（`exec` / `read` / `write` / `run_code`）。真正的变化发生在**控制面到沙箱之间的物理通信通道**——每一类沙箱在各自章节中都会给出最小可运行启动单元与交互细节：

![Agent 与四类沙箱的底层交互链路对比](./assets/agent-sandbox-interaction.svg)
