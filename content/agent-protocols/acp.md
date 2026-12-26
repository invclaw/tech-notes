> [!FOCUS] ACP 传递一轮任务里的交互
> Agent Client Protocol 连接编辑器与编程 Agent。客户端可以渲染计划、工具状态、Diff 和审批，无需猜测终端文本的含义。这里以稳定版 v1 为准，与 Agent 间的 [A2A](#/agent-protocols/acp-and-a2a/a2a) 分开讨论。

## 一次改代码、跑测试的往返

```mermaid
sequenceDiagram
    participant C as 编辑器
    participant A as 编程 Agent
    participant T as 工具服务
    C->>A: initialize 协商版本和能力
    A-->>C: 能力和认证方式
    C->>A: session/new 传入 cwd 与 mcpServers
    A-->>C: sessionId
    C->>A: session/prompt 请求 7
    A-->>C: session/update 计划与工具状态
    opt 需要审批
        A->>C: session/request_permission 请求 81
        C-->>A: 响应 81 允许本次
    end
    A->>T: 通过 MCP 请求运行测试
    T-->>A: 返回测试结果
    A-->>C: session/update 工具结果与回答分片
    A-->>C: 响应 7 返回 stopReason
```

v1 的标准通道是 **stdio**。编辑器通常启动 Agent 子进程，向其 stdin 写入每行一条的 UTF-8 JSON-RPC 2.0 消息，从 stdout 读取返回，日志走 stderr。远程传输见[传输规范与草案](https://agentclientprotocol.com/protocol/v1/transports)。上图假定身份认证已满足，且用户允许本次调用。

## 方法速查与能力协商

例如，客户端在 `initialize` 里声明能读取未保存文件，在 `session/new` 里指定工作区绝对路径。以下只列客户端发出的两条请求，两次请求之间需等待协商成功并完成必要认证。空数组表示没有由客户端注入的 MCP 服务。

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":true}}}}
{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"/workspace/demo","mcpServers":[]}}
```

| 谁发起 | 方法 | 用来做什么 |
|---|---|---|
| 客户端 | `initialize`、按需 `authenticate` | 交换版本、双方能力和认证方式。`auth/status`、`logout` 按声明使用 |
| 客户端 | `session/new`、`session/list`、`session/load`、`session/resume` | 创建或找回对话。load 回放历史，resume 不回放。后面三项都要检查能力 |
| 客户端 | `session/prompt`、`session/cancel` | 发起一轮或通知取消。输入以内容块传递，可用图片、音频和资源类型取决于协商 |
| Agent | `session/update` | **通知**，不带请求 id。正文分片、调用进度、计划、用量等可以交错到达 |
| Agent | `session/request_permission`、`elicitation/create` | **请求**，客户端需要作答。前者询问操作权限，后者按能力收集补充信息。可用 `elicitation/complete` 更新外部流程 |
| Agent | `fs/read_text_file`、`fs/write_text_file`、`terminal/*` | v1 可选。客户端提供编辑缓冲区，或创建终端、读输出、等待退出、终止和释放 |
| 客户端 | `session/options`、`session/set_config_option`、`session/set_mode`、`session/set_title` | 按能力修改配置、模式和标题。模型列表由实现提供 |
| 客户端 | `session/close`、`session/delete` | 分清关闭活跃会话与删除历史。两者都可选 |

## 三种 ID 分别关联什么？

下面截取已建会话 `s1` 中的消息。第一行由客户端发出，其余三行由 Agent 返回。第二、三行之间的审批单独列在下方。每行都是独立 JSON。

```jsonl
{"jsonrpc":"2.0","id":7,"method":"session/prompt","params":{"sessionId":"s1","prompt":[{"type":"text","text":"运行测试"}]}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call","toolCallId":"t1","title":"运行测试","kind":"execute","status":"pending"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call_update","toolCallId":"t1","status":"completed"}}}
{"jsonrpc":"2.0","id":7,"result":{"stopReason":"end_turn"}}
```

`sessionId` 选对话，`id` 配对请求与响应，`toolCallId` 合并同一次工具执行的更新。审批是独立 RPC，即使请求 7 尚未结束，客户端也必须能回答请求 81。`end_turn` 表示这轮结束，测试是否通过还要看退出码。

### 审批为什么还能反向发请求？

两个进程的读写通道同时可用。下面第一条是 Agent 发出的请求，第二条是编辑器确认本次允许。审批使用独立的 `id`，同时携带 `t1`，界面据此把按钮放到正确的工具项下。

```jsonl
{"jsonrpc":"2.0","id":81,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"t1"},"options":[{"optionId":"once","name":"允许本次","kind":"allow_once"},{"optionId":"deny","name":"拒绝","kind":"reject_once"}]}}
{"jsonrpc":"2.0","id":81,"result":{"outcome":{"outcome":"selected","optionId":"once"}}}
```

## 如何把事件映射到界面？

| 渲染区域 | `sessionUpdate` 变体举例 |
|---|---|
| 聊天和工具 | `agent_message_chunk` 追加文字，`tool_call` 建条目，`tool_call_update` 更新状态、文件位置或 Diff |
| 操作引导 | `plan`、`plan_update`、`available_commands_update` 提供计划和斜杠命令 |
| 会话管理 | `usage_update`、`config_option_update`、`compaction_update`、`subagent_update` 表示用量、配置、上下文压缩和子会话。按能力显示 |

编辑文件时，同一个 `tool_call_update` 可以带上 `content`。例如下面是另一次工具调用中的 [Diff 内容块](https://agentclientprotocol.com/protocol/v1/tool-calls)。

```json
{"type":"diff","path":"/workspace/demo/mode.txt","oldText":"test","newText":"debug"}
```

取消时客户端发送无 `id` 的 `session/cancel`，还要对未完成的审批回传 `cancelled`，并等待原 prompt 的取消响应。审批本身不提供[进程隔离](#/agent-sandbox/overview)。

## v2 预览版改变了完成信号

v1 等原请求返回 `stopReason`。v2 预览版在消息插入后返回 `messageId`，前台任务结束看 `state_update` 的 `idle` 与 `stopReason`。v2 移除 v1 客户端文件系统、终端执行和会话模式接口，客户端工具可通过 [MCP](#/agent-protocols/mcp-architecture) 提供。

查阅 [v1 方法总表](https://agentclientprotocol.com/protocol/v1/overview)、[回合与事件](https://agentclientprotocol.com/protocol/v1/prompt-turn)、[信任模型](https://agentclientprotocol.com/protocol/v1/security)和 [v2 迁移指南](https://agentclientprotocol.com/protocol/v2/migration)。应用示例见[远程编程工作台](#/agent-runtime/workspace)。
