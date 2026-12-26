## 四个项目分别提供哪些工具

```mermaid
flowchart LR
    P["Pi（极简 7 个）<br/>默认只开 4 个原语<br/>搜索交由 bash"] --> C["Codex（精炼 ~12 个）<br/>无独立 read/grep<br/>Freeform apply_patch + 持久 PTY"]
    C --> O["OpenCode（均衡 ~20 个）<br/>专用读写/搜索齐全<br/>shell 超时自动转后台"]
    O --> OC["OpenClaw（全栈 40+ 个）<br/>12 个 group:* 策略组<br/>+ tool_search 延迟激活"]
```

| Agent | 内置工具规模 | 核心设计哲学 | 最具代表性的工具巧思 |
|---|---|---|---|
| **[Pi](#/pi/overview)** | **极简 7 个**（默认仅启用 4 个） | 只给最小原子原语，搜索/列目录默认交由 `bash` | 超长输出自动落盘临时文件并返回 `full_output_path` |
| **[Codex](#/codex/overview)** | **精炼 ~12 个**（无独立 `read`/`grep`/`ls`） | 读文件与搜索统一走 `exec_command`；写代码靠专用补丁 | **Freeform 自由格式 `apply_patch`**（不包 JSON 防转义出错）+ `exec_command` 持久化 PTY 与每命令提权参数 |
| **[OpenCode](#/opencode/overview)** | **均衡 ~20 个** | 专用文件/搜索工具齐全，减少模型手写复杂 Shell | `read` 兼顾读文件与列目录；`shell` 超时自动转后台；`subagent` 支持向已完成子 Agent 追问 |
| **[OpenClaw](#/openclaw/overview)** | **全栈 40+ 个**（按 12 个 `group:*` 管理） | 覆盖 IM 消息、定时任务、记忆、浏览器、桌面与多模态 | 工具按 `group:runtime`/`fs`/`memory`/`ui`/`messaging` 分组授权 + 延迟 `tool_search` 防 Schema 撑爆（MCP 大规模挂载治理详见 [MCP 生产治理与安全防线](#/agent-protocols/mcp-governance-and-security)） |

## 怎样设计编辑、检索与按需加载

1. **编辑工具的两条流派**：
   - **JSON 精确替换（Pi / OpenCode `edit`）**：参数极其直观（`oldString` → `newString`），通用模型极易学会；
   - **Freeform 自由补丁（Codex `apply_patch`）**：彻底跳过 JSON 字符串转义（修改含大量引号/反斜杠的代码时错误率骤降），适合经过联合训练的模型。
2. **大输出防撑爆（Truncation + Temp File）**：Pi、OpenCode、OpenClaw 都不会把 10 万行测试日志直接塞回模型，而是**截断返回首尾 + 把全量日志落盘到临时路径**，让模型按需用 `read(offset, limit)` 或 `grep` 精准查。
3. **工具数量膨胀时的治本之策（`tool_search` 延迟发现）**：当内置工具 + MCP 工具超过几十个时，全量塞进请求会疯狂浪费 Input Token 并降低选择准确率——Codex 与 OpenClaw 都引入了 **Tool Search（按需检索再激活 Schema）**，只把核心工具常驻，其余工具按需挂载。

查某一款工具的具体描述时，直接打开[按项目整理的提示词和工具清单](#/system-prompts/verbatim-prompts)。
