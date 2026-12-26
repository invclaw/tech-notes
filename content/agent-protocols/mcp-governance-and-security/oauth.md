## 客户端怎样获得面向目标服务的令牌

对于远程 Streamable HTTP MCP Server（本地 `stdio` 不走 OAuth，凭据由环境变量注入），MCP 将 Server 严格定义为 **OAuth 2.1 Resource Server**，并构建了完整的零预配发现与防劫持链路：

```mermaid
sequenceDiagram
    participant Client as MCP Client
    participant MCP as MCP Server (Resource Server)
    participant AS as Authorization Server
    participant User as 用户安全浏览器

    Client->>MCP: 1. POST /mcp（未携带 Token）
    MCP-->>Client: 401 + WWW-Authenticate: resource_metadata="...", scope="..."
    Client->>MCP: 2. 拉取 RFC 9728 受保护资源元数据 → 获取 AS 地址
    Client->>AS: 3. 拉取 RFC 8414 / OIDC 元数据（强校验 issuer 一致）
    Note over Client,AS: 4. 客户端身份优先走 CIMD（HTTPS URL 作 client_id），DCR 已弃用
    Client->>User: 5. 跳转授权页（必带 PKCE S256 + RFC 8707 resource=MCP URI）
    User-->>Client: 6. 返回授权码 code + RFC 9207 iss（逐字校验防 Mix-Up）
    Client->>AS: 7. 换取受众绑定至该 MCP Server 的 Access Token
    Client->>MCP: 8. Authorization: Bearer <token>（遇 403 触发 Step-Up 增量授权）
```

四个容易被忽略的规范硬要求（核验自 `2026-07-28` 授权规范）：
- **CIMD（Client ID Metadata Documents）取代 DCR（RFC 7591）**：传统动态客户端注册（DCR）容易被海量匿名客户端打爆 AS 数据库并引发垃圾凭据管理难题；`2026-07-28` **正式弃用 DCR**，推荐客户端直接用自托管的 HTTPS 元数据文档 URL 作为 `client_id`；
- **强制 PKCE `S256` 与 RFC 9207 `iss` 逐字校验**：若 AS 元数据未声明 `code_challenge_methods_supported` 客户端必须拒绝继续；收到授权码时必须逐字比对 `iss` 防御 Mix-Up 攻击；
- **强制 RFC 8707 Resource Indicators**：授权与换 Token 请求均必带 `resource=<MCP Server URI>`，确保签发出的 Token 受众（`aud`）只对这一个 MCP Server 有效；
- **严禁 Token Passthrough**：MCP Server **MUST NOT** 接受非发给自身的 Token，也**严禁**把客户端传来的 Bearer Token 原样透传给下游第三方 API；调上游第三方 API 时，MCP Server 必须作为独立 OAuth Client 另行获取授权（例如借前一篇讲的 **URL Mode Elicitation** 引导用户完成授权）。
