## 连接拓扑与实例归属

同一个渠道账号通常由一个常驻 Gateway 管理。控制台、CLI 和设备节点接入这个 Gateway，看到同一组会话和在线状态。要同时运行多套网关，需要分别管理状态、端口和渠道凭据。

模型、渠道和执行后端均可按部署配置替换。

![OpenClaw 整体分层架构全景](./assets/openclaw-arch.svg)

## 握手、请求与事件

控制客户端通过 WebSocket 与 Gateway 建立连接并发起运行。聊天渠道使用各自的接入协议，渠道终端无需直接参与网关握手。

```mermaid
sequenceDiagram
    participant C as 控制台
    participant G as Gateway
    G-->>C: connect.challenge
    C->>G: connect 身份与授权信息
    G-->>C: hello-ok 与初始快照
    C->>G: agent 请求和幂等键
    G-->>C: 已受理，返回 runId
    G-->>C: agent 进度事件
    G-->>C: 结束状态或错误
```

| 协议事件 | 状态语义 |
|---|---|
| 握手成功 | 可以按角色和权限发送请求。设备节点还会声明支持的命令 |
| 返回 `runId` | 服务端已受理请求，工具执行状态由后续事件指示 |
| 运行结束 | 运行结果已确定，渠道投递状态由回执确认 |

## 断线恢复与请求幂等性

重连后先刷新快照和会话历史。实时事件可能出现序号缺口，客户端不能依赖完整重播。要重试带副作用的请求，应复用原幂等键并先确认运行状态，去重缓存有时限。

[Gateway 协议](https://docs.openclaw.ai/gateway/protocol)定义请求、响应和事件的结构。多端实现可从同一份协议定义生成校验和客户端类型。
