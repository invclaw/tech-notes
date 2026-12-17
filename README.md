# Tech Notes · 体系化技术知识库

一个零构建（Zero-Build）、纯静态、面向「架构设计原理 + 图文并茂沉淀」的公开技术知识库。

所有知识内容都是普通 **Markdown 文档 + SVG 架构图**，配合轻量前端静态渲染器，开箱支持多项目树形子目录、Mermaid 流程图、大图缩放滚动预览、明暗主题切换与 `⌘K` 全站搜索。

## 仓库结构

```text
.
├── index.html            # 静态单页入口
├── assets/
│   ├── app.css           # 文档阅读样式、树形侧栏、大图弹窗与深色主题
│   ├── app.js            # 静态路由、多级子页面、搜索、TOC 联动、Mermaid 与缩放灯箱
│   └── *.svg             # 定制架构图与原理图解
├── content/
│   ├── manifest.json     # 项目与多级章节索引（新增项目/子页只需维护此文件）
│   ├── home.md           # 首页内容
│   ├── openclaw/         # 专题 1：OpenClaw 架构设计解析
│   └── agent-sandbox/    # 专题 2：AI Agent 沙箱技术全景
└── vendor/               # 自托管前端依赖（marked / highlight.js / mermaid，无外部 CDN 依赖）
```

## 编写与维护规范

所有新增与修订内容遵循仓库根 [AGENTS.md](./AGENTS.md) 的全局规范：
- **图文并茂优先**：原理、流程、架构与系统设计优先通过定制 SVG / Mermaid 图表、真实报文示例与对比表呈现，禁止大段纯文字墙；
- **体系化组织**：单页过长拆分子页面，跨专题知识点通过站内超链接互相引用；
- **自动化部署**：推送 `main` 分支后由 GitHub Actions 自动校验并同步上线。

## 本地预览

无需安装 Node 依赖或编译，任意静态文件服务器即可启动：

```bash
python3 -m http.server 8080
# 打开 http://127.0.0.1:8080/
```

## 当前已沉淀专题

- **OpenClaw 架构设计解析**：项目全景、Agent Loop 三层嵌套循环与 Steer、上下文修剪与压缩、Session 与多 Agent 隔离、分层记忆与 Dreaming、安全模型与五大沙箱后端
- **Codex 架构设计解析**：Rust 四层解耦架构、Thread/Turn/Item 模型与远端压缩 V2 / WorldState、App-Server 与 Exec-Server 双服务边界、三端原生沙箱与 ExecPolicy / Guardian 审批
- **OpenCode 架构设计解析**：Client/Server 分离与 Effect-TS 内核、单 Fiber 门铃模型与崩溃恢复、后台预压与四级渐进降采样、通配符权限引擎与隐藏 Git 快照时光机
- **Pi 架构设计解析**：极简可组装底座、单文件树形 JSONL 会话与分支摘要、追加式非破坏压缩与超长单轮切分、外置微虚机/凭据代换隔离与供应链加固
- **DeepSeek Harness 架构解析**：Cordis「一切皆插件」内核原理（Proxy/Isolate/Fiber/Effect/Waterfall）、Capability Seam 三角色拆分、Event-Sourced 多代日志、模块化压缩四件套、三端进程沙箱、PTC 运行时、子 Agent 树形控制与带外协议扩展
- **Kimi Code 架构与 Swarm 解析**：VS Code 风格四级 DI 内核与一核六端（含 `apps/vis`）、`/btw` 旁路对话与 `/goal` 长程目标、远程环境/控制，以及三层多 Agent 体系（普通 `Agent`、`AgentSwarm` 128 并发 + `AgentRunBatch` 类 TCP 429 拥塞控制、`/tower` Git Worktree 研发中控）
- **AI Agent 沙箱技术全景**：L1–L5 五级隔离谱系、三大操作系统（macOS Seatbelt / Linux bwrap+Landlock+Seccomp / Windows AppContainer+Job）内核原理、容器与 gVisor/Kata、MicroVM / E2B 与各沙箱最小实践单元
- **大模型推理协议解析**：OpenAI Chat Completions、OpenAI Responses API 与 Anthropic Messages API 的真实请求/返回/SSE 报文对照与服务端上下文治理
- **Browser Use 与 Computer Use**：CDP/Playwright + AXTree 无障碍树定位、纯视觉像素定位与 Xvfb/noVNC 虚拟桌面架构、间接注入防护与人机协同接管（HITL）
- **系统提示词与上下文工程**：四大主流 Agent 系统提示词源码级横评（因模施教、缓存边界切分、行动偏置）与工业级设计法则
- **Agent 互操作协议（MCP / ACP / A2A）**：三协议正交边界全景、MCP `2026-07-28` 无状态重构与 MRTR、Schema 膨胀治理与 OAuth 2.1（CIMD）/ 六大安全防线、ACP v1/v2 与 A2A v1.0 深度解析及五大 Agent 映射
- **A2UI：Agent 原生生成式 UI 协议**：Data-Not-Code 安全哲学与生成式 UI 光谱、v1.0 扁平邻接表 / JSON Pointer 双向绑定 / 双向 RPC、Express 推理格式解耦、Mixable Catalogs 与六端原生 Renderer，以及与 A2A / AG-UI / MCP Apps 的协同模式
- **大模型推理引擎解析**（AI Infra 底层原理）：Prefill/Decode 物理模型与 KV Cache 显存账本、vLLM V1 / SGLang / TensorRT-LLM 1.4 的 Prefix Caching、多级卸载与缓存路由、异步重叠调度、PD 分离、投机/受约束解码及七段源码架构横评
- **Agent 后训练与 RL 基础设施**（AI Infra 底层原理）：静态权重诞生链路与 Harness-Model 联合训练、RLVR/GRPO/DAPO 与训推偏差稳定化（R3 MoE 路由回放 / TIS / OPSM）、`verl` & `slime` 训推混合集群与稀疏权重热同步、多轮 Agentic Rollout 与万级并发沙箱治理
