## 从一次餐厅预订开始

用户要选日期、人数和时段。Agent 发出组件和数据描述，客户端在自己的目录里找到可用的选择器和按钮。用户调整人数时可以只更新本地状态，点下预订后再把动作交给服务端。

![A2UI v1.0 端到端架构全景](./assets/a2ui-architecture-overview.svg)

## 表单比来回追问方便在哪里

传统 Agent 应用在人机交互上长期卡在三个极端之间：

| 既有路线 | 典型做法 | 核心痛点 |
|---|---|---|
| **纯文本聊天** | 让用户用自然语言来回多轮确认日期、人数、偏好、表单项 | 交互带宽极低——填 5 个字段要聊 6 轮，且容易误解 |
| **前端写死静态卡片** | 针对每个业务场景手写固定表单组件，Agent 仅填参数 | 无法应对动态组合的长尾意图；跨组织 [A2A 远端 Agent](#/agent-protocols/acp-and-a2a) 无法自带 UI |
| **直接生成 HTML / JS** | 让 LLM 现场写网页代码塞进沙箱 `iframe` | **跨信任边界风险高**（需严格防 XSS 与凭据外泄）；样式难以贴合宿主设计系统；在 iOS/Android/Flutter 原生端必须套 WebView，性能与体验割裂 |

**A2UI 给出的第四条路**：把“**界面该怎么组合（Agent 负责决策）**”与“**组件怎么画、数据怎么保护（宿主客户端负责执行）**”彻底解耦。

> [!TIP] 与 GUI 自动化的镜像关系
> [Browser Use 与 Computer Use](#/gui-automation/overview) 解决的是**“Agent 反向去读懂并操作存量人类 UI”**；而 **A2UI** 解决的是**“Agent 主动按需构造原生 UI 给人类交互”**——两者恰好构成 Agent 时代人机界面的正反两面。

## 谁负责描述，谁负责执行

1. **安全优先（Security-First：Data, Not Code）**
   - 协议只传递受 JSON Schema 约束的**声明式数据**，严禁携带可执行脚本；
   - 客户端维护一份可信的 **Component Catalog（组件目录白名单）**，远端 Agent 只能从白名单里挑组件组装，绝无能力伪造未授权按钮、窃取页面 DOM 或接触宿主隔离的敏感 PII（如银行卡号/账号凭据）。
2. **大模型友好与流式渐进（LLM-Friendly & Streaming）**
   - 用**扁平邻接表（Adjacency List）**代替深度嵌套树，配合**结构与数据分离**，模型边吐 token 客户端边增量渲染，更新表单值无需重发整棵组件树；
   - 支持**推理格式与线缆协议解耦**（Direct JSON / Express DSL），在服务端编译校验后再发往客户端。
3. **原生渲染与跨端可移植（Native Rendering & Portability）**
   - 同一个远端 Agent 吐出的一套 A2UI 协议流，在 Web 端渲染为 React / Lit / Angular，在移动端渲染为 Flutter / SwiftUI / Jetpack Compose——天然继承宿主主题、暗黑模式与系统无障碍能力（WAI-ARIA / VoiceOver / TalkBack）。

## 哪些界面适合动态生成

A2UI 并非要消灭其他 UI 形态，而是精准卡位在**“高可控原生体验”**与**“动态组合灵活性”**的甜点区：

| 方案层级 | 代表技术 | 渲染载体 | 视觉与性能 | 适用边界 |
|---|---|---|---|---|
| **静态硬编码 UI** | 固定工具卡片 / 原生表单 | 宿主原生组件 | 极高 | 高频固定业务流程，无需 Agent 动态改布局 |
| **声明式原生 UI** | **A2UI v1.0** | 宿主白名单原生组件 | **原生级（无 WebView）** | **跨端、跨信任边界、需要动态表单/卡片/仪表盘且与宿主视觉融合** |
| **沙箱 Web 应用** | **MCP Apps (`ui://`)** | 双重 `iframe` 沙箱 | 网页级（受 iframe 限制） | 需要 3D 画布、复杂自定义图表、交互地图或复用存量完整 Web 应用 |
| **开放代码生成** | 现场生成 HTML/React | 独立沙箱预览页 | 取决于生成质量 | 原型探索、一次性可视化 Artifact 创作 |

> [!TIP] 什么时候**不该**用 A2UI？
> 如果你的界面强依赖任意自定义 CSS 动效、WebGL/Canvas 绘图，或想把一个已经写好的复杂 SaaS Web 工具直接嵌进聊天窗口，优先选用 **MCP Apps（`ui://` 沙箱 HTML）**，或在 A2UI Surface 中直接通过 `McpApp` 组件混合嵌入（详见 [第 3 章 · 生态与 MCP 四大集成模式](#/a2ui/catalog-inference-ecosystem)）。

本文按 [A2UI](https://github.com/google/A2UI) 的 v1.0 协议组织。
