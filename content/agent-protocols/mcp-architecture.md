以日志查询为例。模型只需知道有哪些查询工具、参数怎么填。宿主里的 MCP 客户端负责与提供工具的服务端通信，服务端负责实际查询。

![MCP 2026-07-28 架构大重构：无状态 Streamable HTTP、L7 镜像头与 MRTR 交互模型对照](./assets/mcp-stateless-mrtr-arch.svg)

## 谁负责连接与版本协商

MCP 架构由三类角色构成：**Host**（LLM 应用容器，掌控安全策略与用户同意）、**Client**（Host 内与 Server 保持严格 1:1 关系的连接器）与 **Server**（提供工具/资源/提示词）。Host 决定向每个 Server 传递哪些内容。最小化披露还需要限制工具参数、凭据和进程能访问的文件。

理解现代 MCP，必须先分清 **Legacy（以 `2025-11-25` 为例）** 与 **Modern（`2026-07-28` 起）** 的代际差异：

| 维度 | Legacy 时代（`2025-11-25`） | Modern 时代（`2026-07-28`，SEP-2567 / SEP-2575） |
|---|---|---|
| **连接建立与会话** | 强制三段握手：`initialize` → `InitializeResult` → `notifications/initialized`；HTTP 可选 `Mcp-Session-Id` | **彻底无状态（Stateless）**：移除 `initialize`、`initialized`、`ping` 与 `Mcp-Session-Id`，无连接级状态，任意无状态副本/Serverless 可直接接单 |
| **版本与能力携带** | 握手协商能力，后续 HTTP 请求携带版本头 | **每条请求自包含于 `params._meta`**：必带 `io.modelcontextprotocol/protocolVersion` 与 `io.modelcontextprotocol/clientCapabilities`（兼容 OpenTelemetry `traceparent`/`tracestate`） |
| **发现与版本协商** | `initialize` 响应回退版本 | Server **MUST** 实现 **`server/discover`**；Client 亦可直接调 RPC，遇规范错误码 **`-32022`**（附 `supported` 列表）后自动重试 |
| **Streamable HTTP 形态** | 单端点 POST，独立 GET SSE、DELETE 和断线续传均按支持情况使用 | **收束为纯 POST 单端点**（GET/DELETE 返 `405`），移除 `Last-Event-ID`；长连接推送改为 **向同一端点 POST `subscriptions/listen`**；关闭 SSE 流本身即取消 |
| **L7 网关可观测性** | 网关看不见 JSON Body 里的工具名，难以按工具限流/路由 | **强制 HTTP 镜像头（SEP-2243）**：`Mcp-Method`、`Mcp-Name` 与 `x-mcp-header` 标注的 `Mcp-Param-{Name}`；Server **MUST** 校验与 Body 一致，否则拒收 **`-32020`** |

> [!TIP] `stdio` 与 `Streamable HTTP` 怎么选？
> - **`stdio`（NDJSON 换行定界）**：适合本地 CLI 工具，但官方安全文档明确强调 **`stdio` 不是沙箱**，子进程与客户端共享同一 OS 权限域；
> - **二代 `Streamable HTTP`**：远程与多租户生产首选。强制校验入站 `Origin` 头（无效返 `403` 防 DNS Rebinding），本地调试仅绑定 `127.0.0.1`。

## 工具、资源和提示模板怎样被发现

| 原语 | 控制方 | 核心 RPC 与 `2026-07-28` 关键特性 |
|---|---|---|
| **Tools** | **模型控制**（Model-Controlled） | `tools/list`（**SHOULD 返回确定性排序以保护 LLM Prompt Cache**）、`tools/call`。默认 JSON Schema 2020-12（禁止自动拉取网络 `$ref` 防 SSRF）；支持 **`outputSchema` + `structuredContent`**（放宽为任意 JSON 值）；双轨错误区分协议错误（JSON-RPC `error`）与工具业务错误（`result.isError: true`，供 LLM 自纠）；提供 `ToolAnnotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`，**客户端必须视作不可信输入**） |
| **Resources** | **应用驱动**（Application-Driven） | `resources/list`、`resources/read`（文本或 base64 `blob`）、`resources/templates/list`（RFC 6570 URI 模板）。变更订阅迁移至 向同一端点 POST `subscriptions/listen`；资源不存在改返标准 `-32602` |
| **Prompts** | **用户控制**（User-Controlled） | `prompts/list`、`prompts/get`（渲染返回带角色消息数组，常映射为 UI Slash Command） |

**全局缓存规范（SEP-2549）**：`2026-07-28` 要求 `server/discover`、全部 `*/list` 与 `resources/read` 的成功响应 **MUST** 返回 `resultType: "complete"` 及 **`CacheableResult`（`ttlMs` + `cacheScope: "public" | "private"`）**，与 `listChanged` 推送失效互补。

## 服务端需要补充输入时怎么办

无状态服务端不再拥有持久下推通道，那么工具执行到一半需要向用户要参数或授权怎么办？`2026-07-28` 给出的答案是 **MRTR（Multi Round-Trip Requests，SEP-2322）**：

1. **废除服务端主动 Request**：Server 收到 `tools/call` 后，不再反向发 JSON-RPC Request，而是直接返回 `resultType: "input_required"`，内含 `inputRequests` 与可选不透明 **`requestState`**；
2. **客户端完成交互并换新 ID 重试**：Client 完成表单录入或外部认证后，以**新的 JSON-RPC `id`** 重发原请求，附上 `inputResponses` 并原样回传 `requestState`（Server **MUST** 用 HMAC/AEAD 保护 `requestState` 完整性并绑定用户主体与短 TTL）；
3. **核心客户端原语瘦身（SEP-2577）**：
   - **`Elicitation`（`elicitation/create`）成为唯一活跃的核心客户端原语**：支持 **Form Mode**（扁平基础类型表单，**严禁**索要密码/API Key）与 **URL Mode**（跳出至系统安全浏览器页完成敏感录入或第三方 OAuth，彻底杜绝凭据经手 MCP Client）；
   - **`Roots`、`Sampling`、`Logging` 正式进入弃用期**（至少 12 个月窗口，最早 `2027-07-28` 移除）：官方建议目录改由参数/Resource 传、Server 自行直连 LLM API、日志走 `stderr` 或 OpenTelemetry；
   - **`Tasks` 异步长任务移出核心成为官方扩展 `io.modelcontextprotocol/tasks`（SEP-2663）**：改为服务端主导，精简为 `tasks/get` 轮询 + `tasks/update` 提交中途输入 + `tasks/cancel` 五态状态机（`working` / `input_required` / `completed` / `failed` / `cancelled`）。
