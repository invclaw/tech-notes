> [!FOCUS] 两边都用 Namespace
> 宿主上的 Docker 能创建第一层容器，因为创建动作由宿主运行时执行。换成 Docker in Docker（DinD），第二次创建由已经受第一层限制的进程执行。关键问题是，外层把哪些管理能力留给了内层？

## 追踪一次 mount 调用

```mermaid
flowchart TD
    A["内层 dockerd 启动工作负载"] --> B["运行时为子容器准备挂载"]
    B --> C{"外层继承的 seccomp 允许调用？"}
    C -->|允许| D{"对目标命名空间有 CAP_SYS_ADMIN？"}
    D -->|有| E{"AppArmor 等策略与文件系统允许？"}
    E -->|允许| F["这次挂载成功"]
    C -->|拒绝| G["操作被拦，检查对应策略"]
    D -->|无| G
    E -->|拒绝| G
```

图中列出逻辑条件，内核实际检查还取决于挂载类型和参数。普通 Docker 的默认权限集不包含 `CAP_SYS_ADMIN`。即使单独配置 `userns-remap`，容器 root 有了 UID 映射，默认能力集和系统调用过滤也不会因此全部放开。

新建用户命名空间可以在其中取得局部能力，但父进程安装的 seccomp 过滤器会随 `fork` 继承并跨 `execve` 保留。新命名空间无法解除它。类似地，管理内部网桥需要对相应网络命名空间具备 `CAP_NET_ADMIN`。

## 外层究竟给了什么？

| 外层配置 | 内层运行时的处境 |
|---|---|
| 常规 rootful Docker | 应用默认只拿一组有限的 capabilities。内层引擎可能能响应查询，却在挂载根文件系统或创建桥接网络时失败 |
| Docker 加用户映射 | 改变宿主 UID 对应关系。仍要逐项检查能力、过滤器、设备、存储驱动和 cgroup 委派 |
| 官方经典 DinD 的 `--privileged` | 广泛开放能力和设备，显著削弱外层保护。避免把这种宿主交给不可信任务 |
| 非特权 Incus 加 `security.nesting=true` | root 的管理能力作用于内部命名空间。Incus 调整嵌套相关的 AppArmor 规则，宿主内核仍裁决每一次操作 |

[Incus 6.0.7 的策略模板](https://github.com/lxc/incus/blob/v6.0.7/internal/server/apparmor/instance_lxc.profile.go)分别判断 `nesting` 和 `unprivileged`。两处分支都有挂载相关规则。只看到一条 `mount,` 不能说明启用 nesting 后所有挂载都能成功。宿主模块、OverlayFS 支持和可写的 cgroup 子树仍要单独核对。

## 两种 Docker 环境怎样对照？

在已启用嵌套支持的非特权系统容器上，可以从宿主核对生效配置。再对比普通 Docker 容器的外层策略。以下查询只读取状态，实例名以实际环境为准。

```bash
incus config show lab-a --expanded
docker inspect -f 'privileged={{.HostConfig.Privileged}} capAdd={{.HostConfig.CapAdd}} security={{.HostConfig.SecurityOpt}}' app
```

检查 `security.nesting`、`security.privileged`、UID 映射和宿主内核支持。Docker 的 `CapAdd` 与 `SecurityOpt` 为空表示没有显式追加，仍可能有默认限制。两种外层都可以支持嵌套，也都可能因宿主策略失败。

## 怎么验证第二层真的能跑？

在隔离的测试实例内使用已导入的本地镜像。先确认没有接入宿主 Docker socket，避免把宿主代跑误判为 DinD。

```bash
docker context inspect --format '{{.Endpoints.docker.Host}}'
docker info --format 'storage={{.Driver}} cgroup={{.CgroupVersion}}'
grep -E '^(CapEff|CapBnd|Seccomp):' /proc/self/status
docker run --pull=never --rm --network none busybox:latest echo child-ok
```

`/proc/self/status` 只代表当前检查进程，定位失败时还要核对实际运行时进程和宿主审计日志。`child-ok` 只验证一次离线启动。构建镜像、桥接网络、Compose、资源回收需要分别测试。挂宿主 Docker socket 会把管理能力交给工作负载，风险和独立引擎不同。

同类需求也可以评估 [Sysbox](https://github.com/nestybox/sysbox)。结合[内核边界](#/agent-sandbox/container-and-gvisor/incus)和 [CI Runner 信任范围](#/agent-sandbox/container-and-gvisor/ci)选型。

参考 [Docker 默认权限](https://docs.docker.com/engine/containers/run/)、[Seccomp 过滤](https://docs.docker.com/engine/security/seccomp/)、[Linux 用户命名空间](https://man7.org/linux/man-pages/man7/user_namespaces.7.html)、[过滤器继承](https://man7.org/linux/man-pages/man2/seccomp.2.html)与 [Incus 嵌套 Docker](https://linuxcontainers.org/incus/docs/stable-6.0/faq/)。
