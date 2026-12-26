```mermaid
flowchart TD
    A["模型提出工具请求"] --> B["查找当前工具的能力提供者"] --> C["在策略范围内执行"] --> D["返回代码输出或界面观察"]
```

## 代码如何编排多次工具调用

面对需要连续查几十个文件、做复杂过滤聚合的任务，传统一轮调一次工具极其浪费延迟与 Token。DSH 独立抽出了 **`packages/ptc-runtime`**（同样作为可选能力接缝，不属于循环主干）：

- **四种源码求值形态（`programFormat`）**：
  1. **`function-body`**（异步函数体）：支持顶层 `await` 与 `return`，每次独立新进程；
  2. **`repl`**：持久共享作用域，多轮调用共享变量状态；
  3. **`scoped-repl`**：每次调用拿到之前顶层绑定的拷贝，允许重新声明同名变量而不破坏旧代码；
  4. **`script`**：自动降级转换顶层 `await` 并取末尾表达式作为完成值，按 `scriptPersistence` 可选保留内存状态。
- **安全的宿主绑定注入**：宿主工具以命名空间全局对象（如 `tools`）暴露为异步函数，所有参数与返回值必须过无损 JSON 边界，且绑定名全部设为自有属性防止 `__proto__` 原型链遍历攻击；
- **硬中止与结果化报错**：`AbortSignal` 可在死循环中途硬停程序；程序异常不会抛成框架崩溃，而是写入 `PtcRunResult.error` 字段（同时独立报告沙箱模式与是否被拒绝），交给模型直接诊断自愈。

## 浏览器和桌面能力由谁提供

- **Browser Use（`ctx.browserUse`）与 Computer Use（`ctx.computerUse`）**：
  - 两者都采用**独占具名提供方注册表**（防止同一配置树同时启用多个浏览器/桌面提供方造成工具冲突）；
  - 实验包已覆盖 **Playwright MCP、Chrome DevTools MCP、Stagehand**（Browser Use）以及原生 **CUA + Cua Driver**（Computer Use，带权限管理组合包），详见 [Browser Use 与 Computer Use](#/gui-automation/overview)。
- **Subagent 与 Agent Teams**：
  - `subagent` 接缝背后可以千差万别——既可以本地派生一个子 Agent，也可以把一轮任务委派给外部其他产品；
  - 根会话开启 **Agent Teams** 后，提供共享任务板与任务策略，配合普通 Subagent 控制工具实现身份、通信、发现、中断与收件箱等待（6 大后端契约及 `subagent` / `send_message` / `wait_agent` / `interrupt_agent` / `list_agents` 函数原理详见 [子 Agent 能力接缝、树形通信与控制工具原理](#/deepseek-harness/sandbox-ptc-gui/subagents)）。
