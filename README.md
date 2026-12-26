# Tech Notes · 体系化技术知识库

从首页选择一条阅读路线，或展开专题目录查看全部文章。按 `⌘ K` 或 `Ctrl K` 搜索标题、标签、小节与正文，支持按分类和专题筛选、空格组合关键词、方向键选择和回车跳转。文章末尾的标签可直接发起搜索。搜索项目名会优先打开该项目的第一章，输入「OpenClaw 插话」可以直接查到执行中更正指令的细读页。

## 章与细读

每个专题有一条可以连续读完的主线。主章按读者需要理解的先后排列，读完一章可以直接进入下一章。需要查字段、示例、实现差异或历史版本时，再从侧栏或「本章细读」进入。

以 OpenClaw 为例，第一章只跟踪一条群消息怎样得到答复。第二章解释追问为何能回到同一会话。后续依次讨论模型与工具的往返、执行授权、子任务、窗口压缩和长期记忆。连接握手和服务关停留在第一章的细读页，不影响连续阅读。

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

新增与修订内容遵循仓库根 [AGENTS.md](./AGENTS.md) 的全局规范。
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

`projects[].docs` 只放主章。可选材料放到主章的 `children`，最多一层。章号由排列顺序生成，标题里无需手写编号。每篇摘要说明它能解决的问题。移动章节时保留原来的 `slug`，并把搜索标签、阅读路线和正文引用一起移到实际讲解的位置。

旧书签使用 `?section=N`。这次调整中序号发生变化的小节在原文的 `legacySections` 里记录目标。同页填写新序号，跨页填写 `专题/路径?part=N`。二、三级标题按渲染顺序从 1 计数。新目录和搜索使用 `?part=N`。

1. 在 `content/<project>/` 下写 Markdown。使用二、三级标题划分可以直接跳转的内容。
2. 在 `content/manifest.json` 注册文章及子页面。专题用 `shortName` 和 `focus` 提供短标题与检索提示。原有路径用 `aliases` 保留。首页六条问题路线由 `guides` 维护，每一步的 `route` 填写不带 `#/` 的完整路径。
3. 本地运行 `node scripts/check-site.cjs` 检查站内链接、图片引用、路线和搜索排序。无需安装 npm 包。直接以静态服务器预览时，首次搜索按需读取 Markdown。
4. 部署工作流在临时检出中运行 `node scripts/check-site.cjs --deploy`，生成版本化的 `content/search-index.json` 并在部署副本的清单中登记。线上首次输入关键词时加载一次，此后在浏览器本地筛选。生成文件无需提交。

## 专题索引

下表链接到各专题的第一章，完整目录以网站清单为准。

| 分类 | 专题 | 从这里开始 |
|---|---|---|
| 主流 Agent 解析 | OpenClaw | [一条消息如何变成回复](./content/openclaw/overview.md) |
| 主流 Agent 解析 | Codex | [从编辑器到执行进程](./content/codex/overview.md) |
| 主流 Agent 解析 | OpenCode | [客户端和服务端各管什么](./content/opencode/overview.md) |
| 主流 Agent 解析 | Pi | [Pi 的最小运行时](./content/pi/overview.md) |
| 主流 Agent 解析 | DeepSeek Harness | [插件如何组装出一个 Agent](./content/deepseek-harness/overview.md) |
| 主流 Agent 解析 | Kimi Code | [多个界面如何共用运行时](./content/kimi-code/overview.md) |
| Agent 基建 | Agent 运行原理 | [Agent Loop 与 ReAct](./content/agent-runtime/react.md) |
| Agent 基建 | 提示词与上下文 | [系统提示词如何组织](./content/system-prompts/engineering-principles.md) |
| Agent 基建 | MCP、ACP 与 A2A | [三种协议分别连接谁](./content/agent-protocols/overview.md) |
| Agent 基建 | 模型 API | [模型 API 的输入与输出](./content/llm-protocols/overview.md) |
| Agent 基建 | 沙箱与虚拟化 | [如何选择沙箱边界](./content/agent-sandbox/overview.md) |
| Agent 基建 | 浏览器与桌面操作 | [选 API、浏览器还是桌面](./content/gui-automation/overview.md) |
| Agent 基建 | 生成式界面 A2UI | [A2UI 如何描述界面](./content/a2ui/overview.md) |
| AI Infra 底层原理 | 推理引擎 | [首字延迟与生成速度](./content/inference-engines/overview.md) |
| AI Infra 底层原理 | 后训练与强化学习 | [模型怎样学会使用工具](./content/agent-post-training/overview.md) |
