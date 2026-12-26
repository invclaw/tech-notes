# Tech Notes · 体系化技术知识库

从首页选择一条阅读路线，或展开专题目录查看全部文章。按 `⌘ K` 或 `Ctrl K` 搜索标题、标签、小节与正文，支持按分类和专题筛选、空格组合关键词、方向键选择和回车跳转。文章标签可直接发起搜索。

## 仓库结构

```text
.
├── index.html               # 静态单页入口
├── assets/
│   ├── app.css              # 桌面与移动布局、明暗主题
│   ├── app.js               # 路由、目录、阅读路线与图表
│   ├── search.js            # 小节提取与检索排序
│   └── *.svg                # 架构图与原理图解
├── content/
│   ├── manifest.json        # 分类、专题、章节与阅读路线
│   └── <project>/           # Markdown 正文
├── scripts/check-site.cjs   # 文档、链接、检索测试与索引生成
└── vendor/                  # 本地依赖，无需 CDN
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

## 如何维护目录与搜索

1. 在 `content/<project>/` 下写 Markdown。使用二、三级标题划分可以直接跳转的内容。
2. 在 `content/manifest.json` 注册文章及子页面。专题用 `shortName` 和 `focus` 提供短标题与检索提示。原有路径用 `aliases` 保留。首页六条问题路线由 `guides` 维护，每一步的 `route` 填写不带 `#/` 的完整路径。
3. 本地运行 `node scripts/check-site.cjs` 检查站内链接、图片引用、路线和搜索排序。无需安装 npm 包。直接以静态服务器预览时，首次搜索按需读取 Markdown。
4. 部署工作流在临时检出中运行 `node scripts/check-site.cjs --deploy`，生成版本化的 `content/search-index.json` 并在部署副本的清单中登记。线上首次输入关键词时加载一次，此后在浏览器本地筛选。生成文件无需提交。

## 当前已沉淀专题

- **Agent 运行原理**涵盖 ReAct 执行循环、五个宿主的控制流、编辑器与云端工作区的职责。

- **OpenClaw 架构设计解析**：项目全景、Agent Loop 三层嵌套循环与 Steer、上下文修剪与压缩、Session 与多 Agent 隔离、分层记忆与 Dreaming、安全模型与五大沙箱后端
- **Codex 架构设计解析**：Rust 四层解耦架构、Thread/Turn/Item 模型与远端压缩 V2 / WorldState、App-Server 与 Exec-Server 双服务边界、三端原生沙箱与 ExecPolicy / Guardian 审批
- **OpenCode 架构设计解析**：Client/Server 分离与 Effect-TS 内核、单 Fiber 门铃模型与崩溃恢复、后台预压与四级渐进降采样、通配符权限引擎与隐藏 Git 快照时光机
- **Pi 架构设计解析**：极简可组装底座、单文件树形 JSONL 会话与分支摘要、追加式非破坏压缩与超长单轮切分、外置微虚机/凭据代换隔离与供应链加固
- **DeepSeek Harness 架构解析**：Cordis「一切皆插件」内核原理（Proxy/Isolate/Fiber/Effect/Waterfall）、Capability Seam 三角色拆分、Event-Sourced 多代日志、模块化压缩四件套、三端进程沙箱、PTC 运行时、子 Agent 树形控制与带外协议扩展
- **Kimi Code 架构与 Swarm 解析**：VS Code 风格四级 DI 内核与一核六端（含 `apps/vis`）、`/btw` 旁路对话与 `/goal` 长程目标、远程环境/控制，以及三层多 Agent 体系（普通 `Agent`、`AgentSwarm` 128 并发 + `AgentRunBatch` 类 TCP 429 拥塞控制、`/tower` Git Worktree 研发中控）
- **AI Agent 沙箱技术全景**：L1–L5 五级隔离谱系、三大操作系统（macOS Seatbelt / Linux bwrap+Landlock+Seccomp / Windows AppContainer+Job）内核原理、容器与 gVisor/Kata、Incus 与嵌套 Docker、一次性 CI Runner、MicroVM / E2B 与各沙箱最小实践单元
- **大模型推理协议解析**：OpenAI Chat Completions、OpenAI Responses API 与 Anthropic Messages API 的真实请求/返回/SSE 报文对照与服务端上下文治理
- **Browser Use 与 Computer Use**：CDP/Playwright + AXTree 无障碍树定位、纯视觉像素定位与 Xvfb/noVNC 虚拟桌面架构、间接注入防护与人机协同接管（HITL）
- **系统提示词与上下文工程**：四大主流 Agent 系统提示词源码级横评（因模施教、缓存边界切分、行动偏置）与工业级设计法则
- **Agent 互操作协议（MCP / ACP / A2A）**：三协议正交边界全景、MCP `2026-07-28` 无状态重构与 MRTR、Schema 膨胀治理与 OAuth 2.1（CIMD）/ 六大安全防线、ACP v1/v2 与 A2A v1.0 深度解析及五大 Agent 映射
- **A2UI：Agent 原生生成式 UI 协议**：Data-Not-Code 安全哲学与生成式 UI 光谱、v1.0 扁平邻接表 / JSON Pointer 双向绑定 / 双向 RPC、Express 推理格式解耦、Mixable Catalogs 与六端原生 Renderer，以及与 A2A / AG-UI / MCP Apps 的协同模式
- **大模型推理引擎解析**（AI Infra 底层原理）：Prefill/Decode 物理模型与 KV Cache 显存账本、vLLM V1 / SGLang / TensorRT-LLM 1.4 的 Prefix Caching、多级卸载与缓存路由、异步重叠调度、PD 分离、投机/受约束解码及七段源码架构横评
- **Agent 后训练与 RL 基础设施**（AI Infra 底层原理）：静态权重诞生链路与 Harness-Model 联合训练、RLVR/GRPO/DAPO 与训推偏差稳定化（R3 MoE 路由回放 / TIS / OPSM）、`verl` & `slime` 训推混合集群与稀疏权重热同步、多轮 Agentic Rollout 与万级并发沙箱治理
