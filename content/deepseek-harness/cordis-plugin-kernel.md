![DeepSeek Harness Cordis 插件内核架构](./assets/dsh-cordis-plugin-kernel.svg)

## 依赖就绪时，哪个插件能启动

如果手写启动代码，既要人工维护 `initFs()` → `initToolRead()` 的先后顺序，又很难在运行中途把 `LocalFs` 热替换成 `SshFs`。在 Cordis 中，两个插件完全不互相 `import`，只通过服务名 `'fs'` 声明依赖：

```ts
// 插件 A：提供 ctx.fs 服务（继承 Service）
class LocalFs extends Service {
  constructor(ctx: Context) {
    super(ctx, 'fs') // 注册为 ctx.fs
  }
  read(path: string) { return nodeFs.readFileSync(path, 'utf-8') }
}

// 插件 B：消费 ctx.fs（只声明 inject，不关心背后是本地还是 SSH）
const ToolRead = {
  inject: ['fs'], // 没有 ctx.fs 就挂起等待
  apply(ctx: Context) {
    ctx.tools.register('read_file', ({ path }) => ctx.fs.read(path))
  },
}
```

每次 `ctx.plugin(plugin, config)` 都会创建一个生命周期管理员 **`Fiber`**（经 StandardSchema 校验入参），在 6 个状态间自动流转：

```mermaid
stateDiagram-v2
    [*] --> PENDING: ctx.plugin() 创建 Fiber
    PENDING --> LOADING: inject 声明的所有服务就绪
    LOADING --> ACTIVE: apply() / new Service() 完成
    LOADING --> FAILED: 配置校验或启动抛错
    ACTIVE --> UNLOADING: 依赖服务下线 / 配置变更 / 热重载
    UNLOADING --> PENDING: 逆序执行 disposers 完成（等待依赖恢复）
    ACTIVE --> DISPOSED: fiber.dispose() 终态销毁
    PENDING --> DISPOSED: 父 Fiber 级联卸载
```

- **彻底消灭手写启动序**：在 `packages/bundle/base/cordis.patch.yml` 里，把 `ToolRead` 写在 `LocalFs` 前面照样正常运行——`ToolRead` 先停在 `PENDING`，等 `LocalFs` 上线后自动唤醒；
- **依赖级联热替换**：运行中卸载 `LocalFs` 准备切换 `SshFs` 时，Cordis 自动先把 `ToolRead` 卸载退回 `PENDING`，等 `SshFs` 一上线再自动重跑 `apply()` 接上远程文件系统；
- **防崩溃与防重入**：卸载期间，`fiber.committed` 会**保留旧服务引用直到所有依赖方清理完毕**，避免清理函数访问已撤销服务崩溃；`fiber.inertia` 锁定进行中的转换 Promise，防止并发热重载竞态。

## 插件失效后如何撤销注册

传统插件最容易漏写 `removeEventListener` / `clearInterval` 导致内存泄漏。Cordis 要求把“申请资源”与“释放资源”成对放进 `ctx.effect()`：

```ts
function HeartbeatPlugin(ctx: Context) {
  ctx.effect(() => {
    // 1. 启动时立即执行
    const timer = setInterval(() => console.log('tick'), 1000)
    // 2. 返回清理函数（disposer），存入当前 Fiber 的 _disposables 栈
    return () => clearInterval(timer)
  })
}
```

- **几乎所有 Cordis 注册 API 底层都是 `ctx.effect()`**：`ctx.on(...)` 自动压入摘除监听器、`super(ctx, 'fs')` 自动压入注销服务、`ctx.plugin(Child)` 自动压入卸载子 Fiber、`ctx.tools.register(...)` 自动压入撤下工具 Schema；
- 当 `fiber.dispose()` 触发或上游依赖下线时，Cordis 沿 Fiber 树**自底向上、按注册逆序（LIFO）**执行全部 `disposer`（支持同步、Promise 与 Generator 逐项 `yield`），确保卸载 Provider 时它暴露给模型的工具立即消失，不留任何僵尸状态。

## 同一份代码怎样访问不同上下文

`ToolRead` 的代码写死了 `ctx.fs.read(path)`，Cordis 怎么做到**会话 A 读本机、会话 B 读远端 SSH 且互不打架**？

核心秘密在于：**`ctx` 是一个 ES `Proxy`（`ReflectService.handler`）**，背后由两张表协作解析：
1. 每个 `ctx` 携带自己的“门牌号地图” **`ctx[Context.isolate]`**（服务名 → 唯一 `Symbol` 标签）；
2. 全局共享的服务仓库 **`reflect.store`** 按 **`Symbol` 标签** 存放真正的服务实例。

```ts
// ① 全局根上下文：'fs' 映射默认标签 Symbol(global_fs)
rootCtx.plugin(LocalFs)              // 存到 store[Symbol(global_fs)] = localFs
rootCtx.plugin(ToolRead)             // 读 ctx.fs → 查 Symbol(global_fs) → 拿到 localFs

// ② 为远程会话 B 开辟隔离域（Object.create 零拷贝继承，不修改 rootCtx）
const sshCtx = rootCtx.isolate('fs') // 'fs' 换上全新标签 Symbol(ssh_fs)
sshCtx.plugin(SshFs)                 // 存到 store[Symbol(ssh_fs)] = sshFs
sshCtx.plugin(ToolRead)              // 读 ctx.fs → 查 Symbol(ssh_fs) → 拿到 sshFs！
```

- **零拷贝共享其余能力**：`sshCtx` 通过 `Object.create` 继承父上下文，除 `fs` 隔离外，仍直接共享全局 `ctx.llm`、`ctx.logger`；
- **绝不穿透防逃逸**：在 `sshCtx` 挂载自己的 `SshFs` 前，读取 `sshCtx.fs` 会**直接抛错**，绝不偷偷回退读取父级 `LocalFs`（防止远程沙箱异常时意外穿透读写宿主机文件）；
- **上下文元数据拦截（`ctx.intercept`）**：允许祖先上下文向子树附加服务专属拦截元数据，在解析服务时按层级合并。
