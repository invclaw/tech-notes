> [!FOCUS] 先数内核
> 在一台没有开放嵌套虚拟化的云服务器里，Incus 仍能启动多个系统容器。每个容器运行自己的 Linux 用户空间，系统调用都交给云服务器已有的内核。加上 `--vm` 才会走另一条执行路径。

![同一台云服务器上，系统容器共享内核，虚拟机通过 KVM 启动自己的内核](./assets/incus-kernels.svg)

## 为什么两个 systemd 都是 PID 1？

在已初始化的 Incus 测试主机上，选一个带 systemd 的 Linux 系统镜像。下例创建临时实例，实例名和镜像别名按环境选择。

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

同一个进程在不同层级可以有不同编号。容器内两个 init 各自看到 PID 1，宿主的 `incus info` 能查到两个不同的 PID。`uid_map` 的三列依次是内部起点、外部起点、区间长度。默认非特权容器的映射区间可能重叠，设置 `security.idmap.isolated=true` 才要求分开。

| Linux 机制 | 在实例里观察什么 |
|---|---|
| PID、UTS、IPC | 进程树、主机名、进程间通信对象 |
| Mount 与独立根卷 | 两套 `/etc` 与软件包。挂载视图和磁盘数据隔离要分别配置 |
| Network | 各自在本地监听 80 端口。外部访问还取决于网卡、路由与防火墙 |
| User 与 capabilities | 容器 root 在外部对应映射区间内的非特权 UID。能做哪些管理操作还受[权限策略](#/agent-sandbox/container-and-gvisor/dind)约束 |
| cgroup | 内核统计并限制 CPU、内存和进程数。cgroup 命名空间只改变可见视图 |

## 一条 launch 拆成哪些操作？

下面按创建后再启动的两步 API 画出过程。具体客户端可以合并请求或复用已有资源。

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

## 云平台究竟限制了哪一层？

在常见 x86 云主机上，缺少可用的 KVM 就无法按 Incus 6.0 的 VM 路径再启动硬件加速来宾。系统容器无需这项能力，但仍依赖内核支持用户命名空间、cgroup 等特性。`security.nesting` 影响容器内部再运行运行时的策略，无法给虚拟 CPU 增加 VT-x 或 AMD-V。

要换内核、加载自己的内核模块或隔离互不信任的代码，评估[独立虚拟机或 MicroVM](#/agent-sandbox/microvm-and-cloud)。关心创建速度和宿主密度，继续读 [Btrfs 快照与 CI 容量](#/agent-sandbox/container-and-gvisor/ci)。

依据见 [Incus 实例类型](https://linuxcontainers.org/incus/docs/main/explanation/instances/)、[REST API](https://linuxcontainers.org/incus/docs/main/rest-api/)、[PID 命名空间](https://man7.org/linux/man-pages/man7/pid_namespaces.7.html)、[KVM 嵌套](https://docs.kernel.org/virt/kvm/x86/running-nested-guests.html)和 [Incus 6.0 VM 驱动](https://github.com/lxc/incus/blob/v6.0.0/internal/server/instance/drivers/driver_qemu.go#L8367)。
