> [!FOCUS] 核心设计本质
> 绝大多数 Agent 是「固定特权内核 + 外围工具/钩子槽位」，而 DeepSeek Harness（`dsh`）底层基于内嵌的 **Cordis** 插件运行时（`vendor/cordis/src/`），**连 `AgentLoop`、`Session`、`SystemPrompt`、`Compaction` 本身都是平等插件**。其运转密码浓缩为四个原语：**Proxy 隔离上下文 + Fiber 反应式依赖机 + 可逆 LIFO 副作用 + Waterfall 洋葱事件链**。

![DeepSeek Harness Cordis 插件内核架构](./assets/dsh-cordis-plugin-kernel.svg)

---

## 1. Cordis 内核的四大底层机制

### 1.1 `Context`：原型链继承 + ES `Proxy` 隔离域路由
Cordis 的根 `Context` 在构造时返回 `new Proxy(this, ReflectService.handler)`，所有对 `ctx.tools`、`ctx.fs`、`ctx.llm` 的属性读取全部经由 `ReflectService` 动态解析：

- **零拷贝派生（`ctx.extend(meta)`）**：内部通过 `Object.create` 创建子上下文，自有属性遮蔽父级且绝不修改父对象；
- **服务隔离域（`ctx.isolate(name, label?)`）**：为指定服务换一个新的唯一 `Symbol` 标签，子树内对 `ctx.<name>` 的读写全部落到 `reflect.store[label]`，与父作用域彻底隔离。在隔离域内出现自己的提供方前，读取该服务会直接抛错——**绝不偷偷穿透回退到外层**；
- **元数据拦截（`ctx.intercept(name, config)`）**：允许祖先上下文向子树注入服务专属拦截元数据，在解析服务时按层级自动合并。

### 1.2 `Fiber`：反应式状态机与依赖驱动加载
每次 `ctx.plugin(plugin, config)` 都会创建一个 **`Fiber`** 实例（经 StandardSchema 校验入参），并在 6 个生命周期状态间自动流转：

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

- **彻底消灭手写启动序**：在 `packages/bundle/base/cordis.patch.yml` 中，插件排列顺序**没有任何加载语义**——激活完全由 `inject` 声明的服务可用性驱动。提供方一上线，等待它的 Fiber 自动激活；提供方热替换或下线，依赖方自动先卸载清理，等新提供方就绪后再自动重装；
- **防崩溃与防重入**：卸载期间，`fiber.committed` 会**暂时保留旧服务实现引用直到所有依赖方清理完毕**，防止 teardown 过程读取已撤销服务崩溃；`fiber.inertia` 锁定正在进行的加载/卸载 Promise，杜绝并发热重载竞态。

### 1.3 一切注册皆“可逆副作用”（`ctx.effect` + LIFO 级联回滚）
工具注册、系统提示词段落、事件监听、甚至子 Fiber 自身（挂载在 `parent.fiber.effect(...)` 上），底层全部归结为 `ctx.effect(execute)`：
- `execute` 返回清理函数 `disposer`（支持同步函数、Promise 或逐项 `yield` 的 Generator）；
- 卸载或热重载时，Cordis 沿 Fiber 树**自底向上、按注册逆序（LIFO）**依次执行所有 `disposer`——例如卸载一个 Subagent Provider 时，镜像其生命周期的委派工具 Schema 会立刻从模型上下文撤销，不留任何僵尸状态。

### 1.4 五类事件总线与 `waterfall` 洋葱圈
Cordis 通过 TypeScript 声明合并与 `@mode` 注解约束每类事件的唯一分发模式：

| 分发模式 | 异步 `await` | 执行语义 | 在 DSH 中的典型用法 |
|---|---|---|---|
| **`emit`** | 否 | 同步观察，异常聚合为 `AggregateError` | UI 通知、状态广播 |
| **`parallel`** | 是 | 并发扇出并等待全部结算 | 并行持久化、异步观测 |
| **`serial`** | 是 | 按序等待，遇首个非空/非 `false` 值短路 | `agent/turn-stopping` 回合终局续跑检查 |
| **`bail`** | 否 | 同步按序执行，遇首个 bail 值短路 | 同步策略裁决 |
| **`waterfall`** | 依链而定 | **洋葱环绕中间件**：签名 `(...args, next)`，调 `next()` 委托下游并可改写返回值；**不调 `next()` 即否决/短路** | `system-prompt/assemble`、`agent/pre-step`、`agent/request`、`llm/stream`、`agent/request-error`、`tools/pre-execute` |

> **关键洞察**：DSH 的上下文压缩、工具审批、重试策略、模型路由扩展全部作为平等插件挂在 `waterfall` 洋葱层上，无需修改 `agent-loop` 主干即可改写或拦截每一步。

---

## 2. DSH 在 Cordis 之上的三层 Agent 约束

通用插件总线如果缺乏边界约束，规模一大极易退化成难以追踪的隐式回调网。DSH 用三套结构化原语锁死了复杂度：

1. **Capability Seam（能力接缝）三角色拆分**：每项能力拆分为 **Service Definition**（如 `ctx.fs`、`ctx.subprocess`）+ **Service Provider**（本地/SSH/远端）+ **Consumer**（`tool-bash`、`tool-lsp`）。替换底层两个 Provider，整套终端、文件与代码分析能力即可整体迁往远端沙箱，零工具改写。
2. **多级作用域与 Preset 代际隔离（`packages/core/scope` + `packages/preset`）**：
   - 全局 Host 共享同一套 `AgentLoop`、存储与凭据；
   - **Preset** 通过 `cordis:group` 把局部服务装进独立 `isolate` realm，把人设（`dsh-persona`）、工具子集与压缩策略打包为声明式组合，切换 Preset 仅切换作用域继承关系，不重启全局服务；
   - 单个活跃 `Agent` 以自身对象身份作为不透明 `ScopeKey`，通过 `ScopedLayers`（全局层 + 惰性精确作用域覆盖层）与 `Scoped<T>` 路由载体隔离多会话与子 Agent 注册项。
3. **声明式分层装配（Profile + Bundle + `cordis.patch.yml`）**：
   - 启动时从空列表出发，依次叠加 `dsh-base` 基础包 → 形态包（`web-app` / `acp-app` / `headless` / `sdk-app`）→ 用户 Profile 的 `cordis.patch.yml`（按行 `id` 覆写，支持 `!!js` 动态条件启停）；
   - 执行 `dsh --profile web --dump-config` 打印出的整棵生效插件树里**每一行都可被 patch 替换**，配合 `dsh-hmr` 与 `required`（Fail-fast）/ `optional`（降级继续）启动容错矩阵支撑全形态产品复用。

---

## 3. 架构红利与真实工程代价

| 维度 | 核心优势 | 真实代价与适用边界 |
|---|---|---|
| **架构演进** | 一套底座零分叉出 CLI / Web / Desktop / ACP / TS & Python SDK；把 `ctx.llm` 换为 `llm-replay` 即可确定性回放测试 | 间接层偏厚，控制流分散在 `waterfall` 与 YAML 装配树里，需依赖自动生成的事件/能力图谱辅助排查 |
| **动态扩展** | `inject` + `ctx.effect` LIFO 自动回滚彻底解决热插拔与内存泄漏 | 强绑定 TypeScript 声明合并与内嵌 `vendor/cordis`，前期基建成本远高于 [Pi 极简底座](#/pi/overview) |
