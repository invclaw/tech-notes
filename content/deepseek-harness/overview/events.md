```mermaid
flowchart TD
    A["宿主产生事件或请求"] --> B["按当前作用域找到插件"] --> C["根据事件类型广播或依次处理"] --> D["将最终结果交回调用方"]
```

## 事件分发与 waterfall 的顺序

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

## 这些机制如何用于 Agent

通用插件总线缺乏约束时极易演变为隐式回调网，DSH 用三套结构化原语收束复杂度：

1. **Capability Seam（能力接缝）三角色拆分**：每项能力拆分为 **Service Definition**（如 `ctx.fs`、`ctx.subprocess`）+ **Service Provider**（本地/SSH/远端）+ **Consumer**（`tool-bash`、`tool-lsp`）。替换底层两个 Provider，整套终端、文件与代码分析即可整体迁往远端，零工具改写（与 [Codex 的 `Environment` / `exec-server` 抽象](#/codex/services/exec) 异曲同工）。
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
