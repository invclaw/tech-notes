```mermaid
flowchart TD
    A["远端任务或工具返回界面信息"] --> B["宿主提取组件与数据"] --> C["前端渲染并收集用户动作"] --> D["将动作送回任务上下文"]
```

## 任务、事件与工具结果的承载方式

### A2UI over A2A（跨组织远端 Agent 自带原生界面）
通过 [A2A](#/agent-protocols/acp-and-a2a/a2a) 委派任务时，远端 Agent 可返回表单的声明式描述，由宿主负责组件渲染与交互。
- **能力宣告**：远端 Agent 在 `AgentCard.capabilities.extensions` 中声明 URI `https://a2ui.org/a2a-extension/a2ui/v1.0` 及 `supportedCatalogIds` / `acceptsInlineCatalogs`；
- **协商与传输**：请求侧在消息 `metadata["a2uiRendererCapabilities"]` 中附上自身支持的目录（或 HTTP 头 `X-A2A-Extensions` 显式激活），远端响应将 A2UI 帧装入 A2A `DataPart` 并标注 `mimeType: "application/a2ui+json"`。

### A2UI over AG-UI（实时前后端事件流承载）
**AG-UI** 负责标准化 Agent 后端到前端应用的**实时执行态事件流**（文本流、推理过程、工具执行进度、状态同步、人机中断），而 **A2UI** 负责其中的**声明式原生 UI 载荷**——AG-UI 是“实时状态总线”，A2UI 是跑在总线上的“原生界面蓝图”。

### A2UI 与 MCP / MCP Apps 的四种官方集成模式
A2UI v1.0 与 MCP Apps 可以组合部署。`mcp-overview` 列出以下集成方式。

| 集成模式 | 外层宿主归属 | MCP Server 输出形态 | 核心机制与适用场景 |
|---|---|---|---|
| **1. A2UI 调无头 MCP 工具** | 自有 A2UI 应用 | 普通 JSON / 文本 | 通过 `@a2ui/catalog-mcp` 的 `callMcpTool` 由按钮/输入直接触发 MCP 工具，结果自动写回 Surface Data Model |
| **2. A2UI over MCP** | 自有 A2UI 应用 | `a2ui://` 布局模板（`application/a2ui+json`） | MCP Server 通过 `resources/list` 与 `resources/read` 暴露可复用 A2UI 静态布局，`tools/call` 仅返回极小的 `updateDataModel` 增量，极致省 Token |
| **3. MCP Apps 嵌入 A2UI** | 自有 A2UI 应用 | `ui://` 沙箱 HTML（`text/html;profile=mcp-app`） | 在 A2UI Surface 中直接放置 `McpApp` 组件，用**双重 iframe 沙箱**隔离挂载第三方复杂 HTML 小应用 |
| **4. A2UI 跑在 MCP App 内** | Claude Desktop / Cursor / VS Code 等外部宿主 | 内嵌 A2UI Renderer 的 `ui://` HTML 包 | 当外部宿主只原生支持 MCP Apps 而非 A2UI 时，将 A2UI Web Renderer 打包进 `ui://` 交付，一套 Agent 后端通吃所有宿主 |
