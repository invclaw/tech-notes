用户在编辑器里打开两个项目。两个界面可能共用同一套运行时代码，但不应该共享这次任务的临时状态。Kimi Code 用不同的作用域组织这些依赖。

![Kimi Code v2 架构全景与三层多 Agent 协作](./assets/kimi-code-arch-swarm.svg)

## 依赖注入如何区分应用、会话与任务

Kimi Code v2 的核心引擎位于 `packages/agent-core-v2`，采用类 VS Code 的强类型依赖注入容器（`_base/di`：`InstantiationService` + `CascadeEngine` + `Fiber`），将生命周期严格拆成四级作用域：**`App → Project → Session → Agent`**。

- **一核六端复用**：同一内核同时驱动 **CLI/TUI**（`apps/kimi-code`）、**Web UI**（`kimi web`）、**Electron + Vue 桌面端**（`apps/desktop`，内置 Browser Agent）、**VS Code 扩展**（`apps/vscode`）、**[ACP Server](#/agent-protocols/acp-and-a2a/acp)**（`kimi acp`），并附带独立的 **`apps/vis` 可视化追踪台**（可图形化回放 Wire 帧、`CompactionRibbon` 压缩时间轴与 `SubagentTree`）。
- **树形 Wire 日志与状态韧性**：`wire/` 模块管理事件溯源日志、脱水（`dehydrate`）、断线修复（`repair`）与轮次分叉（`forkTurnSlice`），配合 `fileHistory` + `conversationUndoParticipants` 实现对话与文件级撤销。

项目源码见 [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code)。比较其他实现可看[六个 Agent 的任务分工](#/agent-runtime/architectures)。
