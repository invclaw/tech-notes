> [!NOTE] 规范核验基准
> 本文基于 [google/A2UI](https://github.com/google/A2UI)（`a2ui-project/a2ui`）官方 **v1.0 现行稳定规范**（`specification/v1_0`）整理，同时对照已废弃的 v0.8 与过渡版 v0.9/v0.9.1。

> [!FOCUS] 一句话理解 A2UI
> **A2UI（Agent-to-User Interface）是一套“用数据而非代码描述界面”的开放生成式 UI 协议**：远端 Agent 流式下发符合白名单 Schema 的声明式 JSON 蓝图，客户端直接用宿主自己的原生组件（React / Flutter / SwiftUI / Compose 等）安全渲染，不执行任何外部脚本、也不依赖笨重的 WebView / iframe。

![A2UI v1.0 端到端架构全景](./assets/a2ui-architecture-overview.svg)

---

## 1. 为什么需要 A2UI？纯文本对话与 HTML 生成的三大死结

传统 Agent 应用在人机交互上长期卡在三个极端之间：

| 既有路线 | 典型做法 | 核心痛点 |
|---|---|---|
| **纯文本聊天** | 让用户用自然语言来回多轮确认日期、人数、偏好、表单项 | 交互带宽极低——填 5 个字段要聊 6 轮，且容易误解 |
| **前端写死静态卡片** | 针对每个业务场景手写固定表单组件，Agent 仅填参数 | 无法应对动态组合的长尾意图；跨组织 [A2A 远端 Agent](#/agent-protocols/acp-and-a2a) 无法自带 UI |
| **直接生成 HTML / JS** | 让 LLM 现场写网页代码塞进沙箱 `iframe` | **跨信任边界风险高**（需严格防 XSS 与凭据外泄）；样式难以贴合宿主设计系统；在 iOS/Android/Flutter 原生端必须套 WebView，性能与体验割裂 |

**A2UI 给出的第四条路**：把“**界面该怎么组合（Agent 负责决策）**”与“**组件怎么画、数据怎么保护（宿主客户端负责执行）**”彻底解耦。

> [!TIP] 与 GUI 自动化的镜像关系
> [Browser Use 与 Computer Use](#/gui-automation/overview) 解决的是**“Agent 反向去读懂并操作存量人类 UI”**；而 **A2UI** 解决的是**“Agent 主动按需构造原生 UI 给人类交互”**——两者恰好构成 Agent 时代人机界面的正反两面。

---

## 2. A2UI 的三大核心设计哲学

1. **安全优先（Security-First：Data, Not Code）**
   - 协议只传递受 JSON Schema 约束的**声明式数据**，严禁携带可执行脚本；
   - 客户端维护一份可信的 **Component Catalog（组件目录白名单）**，远端 Agent 只能从白名单里挑组件组装，绝无能力伪造未授权按钮、窃取页面 DOM 或接触宿主隔离的敏感 PII（如银行卡号/账号凭据）。
2. **大模型友好与流式渐进（LLM-Friendly & Streaming）**
   - 用**扁平邻接表（Adjacency List）**代替深度嵌套树，配合**结构与数据分离**，模型边吐 token 客户端边增量渲染，更新表单值无需重发整棵组件树；
   - 支持**推理格式与线缆协议解耦**（Direct JSON / Express DSL），在服务端编译校验后再发往客户端。
3. **原生渲染与跨端可移植（Native Rendering & Portability）**
   - 同一个远端 Agent 吐出的一套 A2UI 协议流，在 Web 端渲染为 React / Lit / Angular，在移动端渲染为 Flutter / SwiftUI / Jetpack Compose——天然继承宿主主题、暗黑模式与系统无障碍能力（WAI-ARIA / VoiceOver / TalkBack）。

---

## 3. 生成式 UI 光谱与选型法则

A2UI 并非要消灭其他 UI 形态，而是精准卡位在**“高可控原生体验”**与**“动态组合灵活性”**的甜点区：

| 方案层级 | 代表技术 | 渲染载体 | 视觉与性能 | 适用边界 |
|---|---|---|---|---|
| **静态硬编码 UI** | 固定工具卡片 / 原生表单 | 宿主原生组件 | 极高 | 高频固定业务流程，无需 Agent 动态改布局 |
| **声明式原生 UI** | **A2UI v1.0** | 宿主白名单原生组件 | **原生级（无 WebView）** | **跨端、跨信任边界、需要动态表单/卡片/仪表盘且与宿主视觉融合** |
| **沙箱 Web 应用** | **MCP Apps (`ui://`)** | 双重 `iframe` 沙箱 | 网页级（受 iframe 限制） | 需要 3D 画布、复杂自定义图表、交互地图或复用存量完整 Web 应用 |
| **开放代码生成** | 现场生成 HTML/React | 独立沙箱预览页 | 取决于生成质量 | 原型探索、一次性可视化 Artifact 创作 |

> [!TIP] 什么时候**不该**用 A2UI？
> 如果你的界面强依赖任意自定义 CSS 动效、WebGL/Canvas 绘图，或想把一个已经写好的复杂 SaaS Web 工具直接嵌进聊天窗口，优先选用 **MCP Apps（`ui://` 沙箱 HTML）**，或在 A2UI Surface 中直接通过 `McpApp` 组件混合嵌入（详见 [第 3 章 · 生态与 MCP 四大集成模式](#/a2ui/catalog-inference-ecosystem)）。

---

## 4. 直击本质：A2UI 不就是 DOM 组件的 JSON 表示吗？

**本质上它确实就是 SDUI（Server-Driven UI，服务端用 JSON 声明式描述组件树）**，与飞书卡片 JSON、大厂移动端动态卡片一脉相承。但它**不是**把 Web DOM（`div` / `style` / `onClick`）序列化成 JSON，而是专门针对**「大模型流式生成」**与**「跨组织不可信 Agent」**做了 5 项工程改造：

| 对比点 | 普通 DOM 的 JSON 表示 | A2UI 的针对性改造 |
|---|---|---|
| **语义白名单 vs DOM/CSS** | 描述 `div`、`style`、`className`，强绑定浏览器 | **无 DOM、无 CSS、无脚本**；仅组合宿主白名单语义组件，一份 JSON 跨 React / Flutter / SwiftUI / Compose 原生渲染 |
| **拍平邻接表 vs 嵌套树** | 深度嵌套 `{ type, children: [...] }`，流式生成极易括号错位 | 拍成一维数组 + `id` 引用，天然适配 **LLM 边吐边渲**与局部增量 patch |
| **自带状态与本地校验** | 纯 DOM JSON 是死快照，交互需手写胶水或频繁回服务端 | 拆开组件骨架与 Data Model，自带 `@path` 双向绑定与 `@checks` 本地校验，填表开窗 **0 延迟不调 LLM** |
| **面向不信任的第三方** | 传统 SDUI 仅用于自家前后端互信场景 | 面向 A2A/MCP 跨组织委派：远端 Agent 只能拼白名单积木、触达不到宿主 DOM/PII、`openUrl` 强制用户点击激活 |
| **推理与传输解耦** | 模型手写完整组件 JSON 极烧输出 Token | 线缆走标准 JSON，模型推理可切紧凑 **Express DSL**（省 ~3 倍输出 Token）由服务端流式编译 |

一句话总结：A2UI 的真正价值不是发明了“用 JSON 画 UI”，而是当一个客户端需要同时接入几十个跨团队、跨厂商 Agent 时，提供一套像 MCP/A2A 一样的**通用原生界面开放约定**。
