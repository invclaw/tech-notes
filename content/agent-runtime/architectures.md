## 先从一次修复找差异

收到「修复失败的测试」后，各个运行时都要找出该读的历史、执行工具并保存结果。下面以各专题记录的实现为例。具体模型与部署方式还会改变可用能力。

```mermaid
flowchart LR
    A["用户从哪里发起？"] --> B["谁持有当前状态？"]
    B --> C["谁驱动工具执行？"]
    C --> D["结果怎样交还用户？"]
```

| 项目 | 先找到什么对象 | 追踪到哪里 |
|---|---|---|
| [OpenClaw](#/openclaw/overview) | 渠道、Agent 和会话键 | [Gateway 如何把消息分流](#/openclaw/sessions-and-agents) |
| [Codex](#/codex/overview) | 线程、回合与条目 | [应用怎样接收事件](#/codex/app-and-exec-server) |
| [OpenCode](#/opencode/overview) | 服务端会话与待处理输入 | [新消息怎样唤醒执行者](#/opencode/loop-and-compaction) |
| [Pi](#/pi/overview) | JSONL 记录与当前分支 | [切换分支后模型看到什么](#/pi/tree-sessions) |
| [DeepSeek Harness](#/deepseek-harness/overview) | 插件作用域与事件日志 | [调用如何留下可恢复的记录](#/deepseek-harness/loop-and-compaction/log) |
| [Kimi Code](#/kimi-code/overview) | 会话服务和任务范围 | [独立任务怎样并行](#/kimi-code/swarm-and-subagents) |

## 需要并行审查时，再比较子任务

下面的图对照前五个项目的子任务模型。Kimi 的批量派发单独看 [Swarm 调度](#/kimi-code/swarm-and-subagents/scheduling)。

![五种子任务创建与结果回传方式](./assets/subagent-architectures.svg)

| 要解决的问题 | 可对照的实现 |
|---|---|
| 父任务不想轮询 | [OpenClaw 的让权与唤醒](#/openclaw/sessions-and-agents/handoff)和 [OpenCode 的完成通知](#/opencode/agents-and-permissions/subagents) |
| 需要继续与子任务交互 | [Codex 的子线程](#/codex/core/subagents)和 [DeepSeek 的树形通信](#/deepseek-harness/sandbox-ptc-gui/subagents) |
| 需要比较一次性运行与持久化 | [Pi 的两种扩展](#/pi/extensions-and-isolation/subagents)和 [Kimi 的任务层次](#/kimi-code/swarm-and-subagents) |

## 最后核对执行权限

同一个角色名无法说明进程能访问哪些文件。分别检查[工具清单](#/system-prompts/builtin-tools)、调用审批和[操作系统隔离](#/agent-sandbox/overview)。文件快照有助于恢复内容，无法阻止命令在执行时读取凭据。

## 会话变长时，下一次请求还带哪些历史？

| 想查的机制 | 从哪里开始 |
|---|---|
| 只缩短旧工具结果 | [OpenClaw 的工具输出修剪](#/openclaw/agent-loop/budget) |
| 提前生成摘要，重建时刷新环境 | [Codex 的窗口重建](#/codex/core/rebuild) |
| 摘要请求本身也超限了 | [OpenCode 的逐级缩减](#/opencode/loop-and-compaction/budget) |
| 保留整棵树，只改变当前视图 | [Pi 的追加式压缩](#/pi/loop-and-compaction/history) |
| 从日志组合下一轮输入 | [DeepSeek Harness 的压缩插件](#/deepseek-harness/loop-and-compaction/budget) |
