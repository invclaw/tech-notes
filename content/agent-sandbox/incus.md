![同一台云服务器上，系统容器共享内核，虚拟机通过 KVM 启动自己的内核](./assets/incus-kernels.svg)

## PID 命名空间与系统进程

Incus 系统容器具有独立的 PID 命名空间。容器内的初始化进程使用 PID 1，在宿主进程表中则具有各自的 PID。以下示例使用已初始化的 Incus 主机和两个临时 Debian 系统容器。

```bash
incus launch images:debian/12 lab-a --ephemeral
incus launch images:debian/12 lab-b --ephemeral
for name in lab-a lab-b; do
  incus exec "$name" -- ps -p 1 -o pid,comm
  incus exec "$name" -- cat /proc/self/uid_map
  incus info "$name" | grep -i '^PID:'
done
incus stop lab-a lab-b
```

`incus info` 中的 PID 对应宿主进程表。`uid_map` 的三列依次为内部 UID 起点、外部 UID 起点和映射区间长度。非特权容器的映射区间可能重叠，`security.idmap.isolated=true` 要求为实例分配独立区间。

| Linux 机制 | 实例内的可观测状态 |
|---|---|
| PID、UTS、IPC | 进程树、主机名、进程间通信对象 |
| Mount 与独立根卷 | 两套 `/etc` 与软件包。挂载视图和磁盘数据隔离要分别配置 |
| Network | 各自在本地监听 80 端口。外部访问还取决于网卡、路由与防火墙 |
| User 与 capabilities | 容器 root 在外部对应映射区间内的非特权 UID。能做哪些管理操作还受[权限策略](#/agent-sandbox/container-and-gvisor/dind)约束 |
| cgroup | 内核统计并限制 CPU、内存和进程数。cgroup 命名空间只改变可见视图 |

## 实例创建与启动流程

创建实例和启动实例对应两个状态变更。客户端可以合并请求或复用已有资源。

```mermaid
sequenceDiagram
    participant C as CLI 或宿主代理
    participant I as Incus 服务
    participant S as 存储池
    participant L as 实例驱动
    C->>I: POST /1.0/instances
    I-->>C: 异步 operation
    I->>S: 从镜像准备独立根卷
    C->>I: 等待操作成功
    C->>I: PUT /1.0/instances/lab-a/state 申请启动
    I->>L: 配置设备和资源限制
    alt 系统容器
        L->>L: liblxc 准备命名空间并启动 init
    else 虚拟机
        L->>L: QEMU 与 KVM 启动来宾内核
    end
    I-->>C: 通过操作状态确认结果
```

本地客户端通过 Unix socket 发 HTTP 请求，远程可配置 HTTPS。创建、启动、业务就绪是三个检查点。`GET /1.0/instances/lab-a/state` 可查实例状态，Runner 能接单还要看内部服务。管理套接字只交给可信宿主代理。

## 云平台限制与 KVM 依赖

在常见 x86 云主机上，缺少可用的 KVM 就无法按 Incus 6.0 的 VM 路径再启动硬件加速来宾。系统容器无需这项能力，但仍依赖内核支持用户命名空间、cgroup 等特性。`security.nesting` 影响容器内部再运行运行时的策略，无法给虚拟 CPU 增加 VT-x 或 AMD-V。

[虚拟机与 MicroVM](#/agent-sandbox/microvm-and-cloud)可以使用独立内核。容器的实例创建开销与宿主容量见 [Btrfs 快照与 CI 容量](#/agent-sandbox/container-and-gvisor/ci)。

依据见 [Incus 实例类型](https://linuxcontainers.org/incus/docs/main/explanation/instances/)、[REST API](https://linuxcontainers.org/incus/docs/main/rest-api/)、[PID 命名空间](https://man7.org/linux/man-pages/man7/pid_namespaces.7.html)、[KVM 嵌套](https://docs.kernel.org/virt/kvm/x86/running-nested-guests.html)和 [Incus 6.0 VM 驱动](https://github.com/lxc/incus/blob/v6.0.0/internal/server/instance/drivers/driver_qemu.go#L8367)。
