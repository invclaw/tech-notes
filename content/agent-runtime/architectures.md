## 运行时职责与核心对象

对照项包括请求入口、状态持有者、工具调度者和结果交付方式。各项以对应专题记录的版本为准。

```mermaid
flowchart LR
    A["请求入口"] --> B["会话状态管理"]
    B --> C["工具调度与执行"]
    C --> D["事件与结果投递"]
```

| 项目 | 核心对象 | 实现条目 |
|---|---|---|
| [OpenClaw](#/openclaw/overview) | 渠道、Agent 和会话键 | [Gateway 消息路由](#/openclaw/sessions-and-agents) |
| [Codex](#/codex/overview) | 线程、回合与条目 | [应用事件订阅](#/codex/app-and-exec-server) |
| [OpenCode](#/opencode/overview) | 服务端会话与待处理输入 | [输入队列与执行者唤醒](#/opencode/loop-and-compaction) |
| [Pi](#/pi/overview) | JSONL 记录与当前分支 | [会话树与分支上下文](#/pi/tree-sessions) |
| [DeepSeek Harness](#/deepseek-harness/overview) | 插件作用域与事件日志 | [事件日志与恢复](#/deepseek-harness/loop-and-compaction/log) |
| [Kimi Code](#/kimi-code/overview) | 会话服务和任务范围 | [Swarm 并发调度](#/kimi-code/swarm-and-subagents) |

## 子任务与结果交付

图中列出五个项目的子任务模型。Kimi Code 的批处理实现见 [Swarm 调度](#/kimi-code/swarm-and-subagents/scheduling)。

![五种子任务创建与结果回传方式](./assets/subagent-architectures.svg)

| 交互方式 | 项目实现 |
|---|---|
| 事件驱动的任务完成通知 | [OpenClaw 的让权与唤醒](#/openclaw/sessions-and-agents/handoff)和 [OpenCode 的完成通知](#/opencode/agents-and-permissions/subagents) |
| 跨线程双向通信 | [Codex 的子线程](#/codex/core/subagents)和 [DeepSeek 的树形通信](#/deepseek-harness/sandbox-ptc-gui/subagents) |
| 一次性运行与持久任务 | [Pi 的两种扩展](#/pi/extensions-and-isolation/subagents)和 [Kimi 的任务层次](#/kimi-code/swarm-and-subagents) |

## 工具权限与执行隔离

文件访问能力由[工具清单](#/system-prompts/builtin-tools)、调用审批和[操作系统隔离](#/agent-sandbox/overview)共同决定。文件快照用于恢复内容，无法限制进程在运行过程中读取凭据。

## 历史记录与上下文压缩

| 历史处理方式 | 项目实现 |
|---|---|
| 只缩短旧工具结果 | [OpenClaw 的工具输出修剪](#/openclaw/agent-loop/budget) |
| 提前生成摘要，重建时刷新环境 | [Codex 的窗口重建](#/codex/core/rebuild) |
| 摘要请求超限处理 | [OpenCode 的逐级缩减](#/opencode/loop-and-compaction/budget) |
| 保留整棵树，只改变当前视图 | [Pi 的追加式压缩](#/pi/loop-and-compaction/history) |
| 从日志组合下一轮输入 | [DeepSeek Harness 的压缩插件](#/deepseek-harness/loop-and-compaction/budget) |
