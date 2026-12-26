# Tech Notes · AI 工程知识库

## 分类索引

| 分类 | 专题 | 主要内容 |
|---|---|---|
| 主流 Agent 解析 | [OpenClaw](./content/openclaw/overview.md) | Gateway、会话、执行、记忆与安全 |
| 主流 Agent 解析 | [Codex](./content/codex/overview.md) | 线程与回合、执行服务、审批与沙箱 |
| 主流 Agent 解析 | [OpenCode](./content/opencode/overview.md) | 服务端调度、权限与快照回滚 |
| 主流 Agent 解析 | [Pi](./content/pi/overview.md) | 树形会话、分支摘要与扩展 |
| 主流 Agent 解析 | [DeepSeek Harness](./content/deepseek-harness/overview.md) | Cordis 插件、事件日志与上下文压缩 |
| 主流 Agent 解析 | [Kimi Code](./content/kimi-code/overview.md) | 依赖注入、Swarm 与多 Agent 并发 |
| Agent 基建 | [Agent 运行原理](./content/agent-runtime/react.md) | ReAct、运行时架构与云端工作区 |
| Agent 基建 | [提示词与上下文](./content/system-prompts/engineering-principles.md) | 系统指令、内置工具与缓存策略 |
| Agent 基建 | [MCP、ACP 与 A2A](./content/agent-protocols/overview.md) | 工具接入、编辑器会话与跨服务委派 |
| Agent 基建 | [模型 API](./content/llm-protocols/overview.md) | OpenAI 与 Anthropic 请求、流式事件与状态 |
| Agent 基建 | [沙箱与虚拟化](./content/agent-sandbox/overview.md) | 进程、Docker、Incus 与 MicroVM |
| Agent 基建 | [浏览器与桌面操作](./content/gui-automation/overview.md) | CDP、视觉定位与人工接管 |
| Agent 基建 | [生成式界面 A2UI](./content/a2ui/overview.md) | 数据模型、组件目录与原生渲染 |
| AI Infra 底层原理 | [推理引擎](./content/inference-engines/overview.md) | KV Cache、批处理与推理加速 |
| AI Infra 底层原理 | [后训练与强化学习](./content/agent-post-training/overview.md) | 训练算法、权重同步与并发采样 |

## 目录与检索

专题下按技术对象和机制组织条目。OpenClaw 包含系统架构、会话路由、执行循环、上下文管理、长期记忆、子 Agent 与安全。配置项、协议字段和实现细节可独立查阅。

`⌘ K` 或 `Ctrl K` 打开检索，匹配标题、标签、小节和正文。支持分类和专题筛选、空格组合关键词、方向键选择与回车跳转。条目底部的标签可直接用于搜索。

## 仓库结构

```text
.
├── index.html               # 静态单页入口
├── assets/
│   ├── app.css              # 桌面与移动布局、明暗主题
│   ├── app.js               # 路由、目录、搜索与图表
│   ├── search.js            # 小节提取与检索排序
│   └── *.svg                # 架构图与原理图解
├── content/
│   ├── manifest.json        # 分类、专题与条目元数据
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

## 目录与搜索维护

`projects[].docs` 登记专题下的条目，`children` 登记直接从属的子条目，最多一层。标题使用技术对象或机制名称，摘要概括定义与范围。移动条目保留原有 `slug`，同步检查检索标签和正文链接。

旧书签使用 `?section=N`。这次调整中序号发生变化的小节在原文的 `legacySections` 里记录目标。同页填写新序号，跨页填写 `专题/路径?part=N`。二、三级标题按渲染顺序从 1 计数。新目录和搜索使用 `?part=N`。

1. 在 `content/<project>/` 下写 Markdown。使用二、三级标题划分可以直接跳转的内容。
2. 在 `content/manifest.json` 注册文章及子页面。专题用 `shortName` 和 `focus` 提供短标题与检索提示。原有路径用 `aliases` 保留。
3. 本地运行 `node scripts/check-site.cjs` 检查站内链接、图片引用、标题、书签和搜索排序。无需安装 npm 包。直接以静态服务器预览时，首次搜索按需读取 Markdown。
4. 部署工作流在临时检出中运行 `node scripts/check-site.cjs --deploy`，生成版本化的 `content/search-index.json` 并在部署副本的清单中登记。线上首次输入关键词时加载一次，此后在浏览器本地筛选。生成文件无需提交。
