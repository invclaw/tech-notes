> [!FOCUS] 两大生产落地关键
> 1. **把“适合模型生成的语法”与“适合跨端传输的协议”解耦**：线上永远走标准 JSON Schema，但模型推理可切换紧凑 **Express DSL**，直降 Token 成本与括号幻觉；
> 2. **把 A2UI 放进完整的四层协议栈**：A2UI 与 [MCP / ACP / A2A](#/agent-protocols/overview) 以及 AG-UI 并非互斥竞争，而是正交互补。

![Agent 协议四层协同与生成式 UI 光谱](./assets/a2ui-protocol-ecosystem.svg)

---

## 1. 推理格式解耦：Direct JSON vs Express DSL

标准 JSON 很适合作为线缆协议（自描述、强 Schema 校验、跨语言），但**直接逼大模型逐 token 手写 Wire JSON 有三个致命代价**：
1. 重复键名（`"id"`、`"component"`、`"@path"`）和手写 ID 使输出长度暴涨至紧凑构造语法的 **~3 倍**；
2. 把完整 JSON Schema 塞进 System Prompt 消耗约 **~2 倍** 输入 Token；
3. 深层花括号、引号转义与跨节点 ID 引用在小模型/快模型上极易出错。

A2UI Agent SDK 因此将**推理格式（Inference Format）**与**线缆协议（Wire Protocol）**彻底分离，由服务端 `A2uiRequestProcessor` 走三段编译闭环：

```mermaid
flowchart LR
    Cat["协商后的 Catalog Schema<br/>+ instructions + few-shot"] --> PG["1. PromptGenerator<br/>转为紧凑签名提示词"]
    PG --> LLM["2. LLM 推理输出<br/>&lt;a2ui&gt;Express&lt;/a2ui&gt;<br/>或 &lt;a2ui-json&gt;JSON&lt;/a2ui-json&gt;"]
    LLM --> Parse["3. Parser / ResponseStream<br/>流式修复截断块 + 编译为 v1.0 JSON"]
    Parse --> Val{"校验 Schema &<br/>邻接表引用完整性"}
    Val -->|"通过"| Wire["输出标准 application/a2ui+json<br/>发往任意端侧 Renderer"]
    Val -->|"失败"| Retry["标准错误格式回传模型自我修正"]
    Retry --> LLM
```

### 直观对比：同一个登录表单的 Express DSL 写法
在 Express 推理格式下，模型只需写出极紧凑的位置参数构造语句，服务端自动编译为标准的 `createSurface` + `updateComponents` + `updateDataModel`：

```text
$/email = ""
$/password = ""
root = Card(main_column)
main_column = Column([title, email_field, password_field, login_btn])
title = Text("## Welcome back")
email_field = TextField("Email", $/email, [?required("Email is required"), ?email("Invalid email")])
password_field = TextField("Password", $/password, _, "obscured", [?length(8, "At least 8 chars")])
login_btn = Button(Text("Sign in"), _, Event("login", {email: $/email}))
```

---

## 2. Mixable Catalogs 治理与多端原生 Renderer 矩阵

生产应用极少只用 Basic Catalog，通常会封装自己的企业级组件库（如 `OrderSummaryCard`、`StockKlineChart`、`ApprovalDrawer`）。A2UI v1.0 对自定义 Catalog 制定了严格的可验证契约：

1. **多目录混编与严格解析顺序**：客户端通过 `supportedCatalogIds`（及可选 `inlineCatalogs`）向 Agent 宣告支持的目录（所有混编目录必须同一协议大版本）。渲染组件时，Renderer 先查组件级 `@catalogId`，再回退到 Surface 默认 `catalogId`；**两者皆无则直接报错拒渲**，绝不盲猜兜底。
2. **结构引用强类型铁律**：自定义 Catalog 中凡是引用子组件 ID 的属性，**必须** `$ref` 指向 `common_types.json#/$defs/ComponentId` 或 `ChildList`（不能偷懒写成 `type: "string"`），否则静态校验器无法检查父子引用是否悬空。
3. **函数权限边界**：在 Catalog 中声明每个函数的 `allowedCallers`（允许 Agent 调、Renderer 调或双向）、`returnType` 与 `requiresUserActivation`，由运行时强制鉴权。

### 官方原生 Renderer SDK 矩阵（无需 WebView）

| 目标平台 / 框架 | 官方包名 | 协议支持水位 |
|---|---|---|
| **Flutter** | `a2ui_flutter` (pub.dev) | v0.9.1 / **v1.0** |
| **React** | `@a2ui/react` (npm) | v0.8 / v0.9.1 / **v1.0** |
| **Lit (Web Components)** | `@a2ui/lit` (npm) | v0.8 / v0.9.1 / **v1.0** |
| **Angular** | `@a2ui/angular` (npm) | v0.8 / v0.9.1 / **v1.0** |
| **SwiftUI (Apple)** | `A2UISwiftUI` + `BasicCatalogSwiftUI` (SwiftPM) | v0.9.1 / **v1.0** |
| **Jetpack Compose (Android)** | `androidx.a2ui.compose` + `material3-a2ui` | v0.9.1 |

> 此外，社区已出现如 Vercel `json-render`（提供 A2UI 适配器）、OpenUI 等多套兼容生态工具。

---

## 3. 四层协议协同：A2UI 如何与 A2A、AG-UI、MCP 配合？

### 3.1 A2UI over A2A（跨组织远端 Agent 自带原生界面）
当你的主控 Agent 通过 [A2A v1.0](#/agent-protocols/acp-and-a2a) 调用远端差旅或财务 Agent 时，远端 Agent 可以顺带返回一个可交互的“选座/报销审批表单”，且无需把内部代码交给宿主：
- **能力宣告**：远端 Agent 在 `AgentCard.capabilities.extensions` 中声明 URI `https://a2ui.org/a2a-extension/a2ui/v1.0` 及 `supportedCatalogIds` / `acceptsInlineCatalogs`；
- **协商与传输**：请求侧在消息 `metadata["a2uiRendererCapabilities"]` 中附上自身支持的目录（或 HTTP 头 `X-A2A-Extensions` 显式激活），远端响应将 A2UI 帧装入 A2A `DataPart` 并标注 `mimeType: "application/a2ui+json"`。

### 3.2 A2UI over AG-UI（实时前后端事件流承载）
**AG-UI** 负责标准化 Agent 后端到前端应用的**实时执行态事件流**（文本流、推理过程、工具执行进度、状态同步、人机中断），而 **A2UI** 负责其中的**声明式原生 UI 载荷**——AG-UI 是“实时状态总线”，A2UI 是跑在总线上的“原生界面蓝图”。

### 3.3 A2UI 与 MCP / MCP Apps 的四种官方集成模式
很多人容易把 **A2UI** 与 **MCP Apps（`ui://` 沙箱 HTML）** 当成“二选一对手”，实际上 A2UI v1.0 官方专门给出了**四种互补共生模式**（参见 `mcp-overview` 规范）：

| 集成模式 | 外层宿主归属 | MCP Server 输出形态 | 核心机制与适用场景 |
|---|---|---|---|
| **1. A2UI 调无头 MCP 工具** | 自有 A2UI 应用 | 普通 JSON / 文本 | 通过 `@a2ui/catalog-mcp` 的 `callMcpTool` 由按钮/输入直接触发 MCP 工具，结果自动写回 Surface Data Model |
| **2. A2UI over MCP** | 自有 A2UI 应用 | `a2ui://` 布局模板（`application/a2ui+json`） | MCP Server 通过 `resources/list` 与 `resources/read` 暴露可复用 A2UI 静态布局，`tools/call` 仅返回极小的 `updateDataModel` 增量，极致省 Token |
| **3. MCP Apps 嵌入 A2UI** | 自有 A2UI 应用 | `ui://` 沙箱 HTML（`text/html;profile=mcp-app`） | 在 A2UI Surface 中直接放置 `McpApp` 组件，用**双重 iframe 沙箱**隔离挂载第三方复杂 HTML 小应用 |
| **4. A2UI 跑在 MCP App 内** | Claude Desktop / Cursor / VS Code 等外部宿主 | 内嵌 A2UI Renderer 的 `ui://` HTML 包 | 当外部宿主只原生支持 MCP Apps 而非 A2UI 时，将 A2UI Web Renderer 打包进 `ui://` 交付，一套 Agent 后端通吃所有宿主 |

---

## 4. 架构设计一句话总结

- 纵向接工具与数据源 → **[MCP](#/agent-protocols/mcp-architecture)**
- IDE / 编辑器宿主交互 → **[ACP](#/agent-protocols/acp-and-a2a)**
- 横向跨组织 Agent 委派 → **[A2A](#/agent-protocols/acp-and-a2a)**
- 前端实时执行态流同步 → **AG-UI**
- **跨端、跨信任边界、零脚本原生动态 UI → A2UI v1.0**（需要自由画布/遗留网页时再叠加 MCP Apps 双 iframe 沙箱）。
