> [!FOCUS] 核心设计本质
> 绝大多数 Agent 是「固定特权内核 + 外围工具/钩子槽位」，而 DeepSeek Harness（`dsh`）底层基于内嵌的 **Cordis** 插件运行时（`vendor/cordis/src/`），**连 `AgentLoop`、`Session`、`SystemPrompt`、`Compaction` 本身都是平等插件**。其运转密码浓缩为四个原语：**Fiber 反应式依赖机 + 可逆 LIFO 副作用 + Proxy 隔离上下文 + Waterfall 洋葱事件链**。

![DeepSeek Harness Cordis 插件内核架构](./assets/dsh-cordis-plugin-kernel.svg)

> [!NOTE] 先看懂下文贯通示例里的 `ctx.fs` 是什么？
> **`fs` 即 File System（文件系统）**，负责读、写、编辑文件与列目录。在 DSH 中，所有需要碰文件的工具（`tool-fs`、`tool-fs-search`、`tool-skill`）**绝不直接写死 `import fs from 'node:fs'`**，而是统一调用服务接缝 **`ctx.fs`**——本地跑时背后挂本地磁盘 Provider；连远端开发机或云沙箱时换成 SSH/远程 Provider，所有工具一行不改即自动操作远端文件，还能通过 `fs/*` 钩子拦截 `.env`、`~/.ssh` 等敏感路径。

下面用**同一个 4 模块迷你 Agent 例子**（`LocalFs` + `ToolRead` + `Approval` + `SshFs` 隔离会话），逐一拆解 Cordis 四个内核原语的真实工作原理。

---

## 1. `Fiber` + `inject`：反应式状态机与依赖驱动加载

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

---

## 2. `ctx.effect`：一切注册皆可逆副作用（LIFO 级联回滚）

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

---

## 3. `Context` 的 `Proxy` + `ctx.isolate()`：为什么同一句 `ctx.fs` 在不同会话拿到不同后端？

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

---

## 4. 五类事件总线与 `ctx.waterfall` 洋葱圈

普通 `EventEmitter.emit` 只能单向通知，无法拦截或改写返回值。Cordis 严格区分五种分发模式（配合 TS 声明合并与 `@mode` 校验），其中 **`waterfall`** 就是 Koa 风格的洋葱环绕中间件：

```ts
// ① 工具执行器发射 waterfall，最后一个参数是“最内层默认行为”
const result = await ctx.waterfall('tools/execute', call, async () => {
  return await call.run()
})

// ② 审批与脱敏插件（外挂，完全不改工具执行器一行代码）
ctx.on('tools/execute', async (call, next) => {
  if (call.path.endsWith('.env')) {
    return { error: '拒绝读取敏感文件 .env' } // 不调 next() = 一票否决短路！
  }
  const output = await next()                  // 放行给下一层或 call.run()
  return maskApiKeys(output)                   // 拿到下游结果做后置脱敏再返回
})
```

| 分发模式 | 异步 `await` | 执行语义 | 在 DSH 中的典型用法 |
|---|---|---|---|
| **`emit`** | 否 | 同步观察，异常聚合为 `AggregateError` | UI 通知、状态广播 |
| **`parallel`** | 是 | 并发扇出并等待全部结算 | 并行持久化、异步观测 |
| **`serial`** | 是 | 按序等待，遇首个非空/非 `false` 值短路 | `agent/turn-stopping` 回合终局续跑检查 |
| **`bail`** | 否 | 同步按序执行，遇首个 bail 值短路 | 同步策略裁决 |
| **`waterfall`** | 依链而定 | **洋葱环绕中间件**：调 `next()` 委托下游并可改写返回值；**不调 `next()` 即否决短路** | `system-prompt/assemble`、`agent/pre-step`、`agent/request`、`llm/stream`、`agent/request-error`、`tools/pre-execute` |

> **一句话串联四大原语**：**`Fiber + inject`** 管依赖自动启停，**`ctx.effect`** 管卸载逆序清场，**`Proxy + isolate`** 管同码异域隔离，**`waterfall`** 管不改主干拦截改写流程。

---

## 5. DSH 在 Cordis 之上的三层 Agent 约束与工程取舍

通用插件总线缺乏约束时极易演变为隐式回调网，DSH 用三套结构化原语收束复杂度：

1. **Capability Seam（能力接缝）三角色拆分**：每项能力拆分为 **Service Definition**（如 `ctx.fs`、`ctx.subprocess`）+ **Service Provider**（本地/SSH/远端）+ **Consumer**（`tool-bash`、`tool-lsp`）。替换底层两个 Provider，整套终端、文件与代码分析即可整体迁往远端，零工具改写（与 [Codex 的 `Environment` / `exec-server` 抽象](#/codex/app-and-exec-server) 异曲同工）。
2. **多级作用域与 Preset 代际隔离（`packages/core/scope` + `packages/preset`）**：
   - 全局 Host 共享 `AgentLoop`、存储与凭据；
   - **Preset** 通过 `cordis:group` 把局部服务装进独立 `isolate` realm（组合 `dsh-persona` 人设、工具子集与压缩策略），切换 Preset 仅切换作用域继承链，不重启全局服务；
   - 单个活跃 `Agent` 以自身对象身份作为 `ScopeKey`，通过 `ScopedLayers` 与 `Scoped<T>` 隔离多会话与子 Agent 注册项。
3. **声明式分层装配（Profile + Bundle + `cordis.patch.yml`）**：
   - 按序叠加 `dsh-base` 基础包 → 形态包（`web-app` / `acp-app` / `headless` / `sdk-app`）→ 用户 Profile 的 `cordis.patch.yml`（按行 `id` 覆写，支持 `!!js` 动态条件启停），执行 `dsh --profile web --dump-config` 看到的每一行均可被 patch 替换，并由 `dsh-hmr` 与 `required`/`optional` 启动容错矩阵保障稳定性。

| 维度 | 核心优势 | 真实代价与适用边界 |
|---|---|---|
| **多形态与可测试性** | 一套底座零分叉出 CLI / Web / Desktop / ACP / TS & Python SDK；换掉 `ctx.llm` 为 `llm-replay` 即可确定性回放测试 | 间接层偏厚，控制流分散在 `waterfall` 与 YAML 装配树里，需依赖自动生成的事件/能力图谱辅助排查 |
| **动态扩展治理** | `inject` + `ctx.effect` LIFO 自动回滚彻底解决热插拔与内存泄漏 | 强绑定 TS 声明合并与内嵌 `vendor/cordis`，前期基建成本远高于 [Pi 极简底座](#/pi/overview) |
