```mermaid
flowchart TD
    A["取得当前环境基线"] --> B["记录运行期间的变化"] --> C["压缩时重新读取环境"] --> D["以最新基线装配窗口"]
```

## 哪些信息属于当前环境

[重建示例](#/codex/core/rebuild)的第二层提到“压缩时要丢弃旧的 `WorldState`、重新全量渲染一份最新的”。那么 `WorldState` 究竟是什么？

一句话概括：**`WorldState` 是 Codex 为大模型维护的「当前运行时世界全景快照」**——把会话期间所有可能动态变化、又必须让模型实时知晓的外部环境与能力事实，抽象成一组结构化板块，按**“开窗全量渲染 → 平时仅发增量 Diff → 压缩时弃旧重算新基线”**的方式同步给模型。

### `WorldState` 包含的六大板块

| 板块 | 具体内容 | 为什么必须动态追踪？ |
|---|---|---|
| **1. 运行环境与后台命令会话** | 当前工作区路径、可用执行环境清单、以及当前仍在后台运行/挂起的命令会话列表 | 切目录、切远端环境、或后台起了长跑服务时，模型必须知道真实运行现场 |
| **2. 权限、沙箱与协作模式** | 当前沙箱与权限说明、审批/协作模式、实时语音连接状态等 | 用户中途可能放宽或收紧沙箱、切换协作模式，模型不能按 1 小时前的旧权限行事 |
| **3. 指令与规范层** | 按目录动态发现的 `AGENTS.md` 工程规范、托管开发者指令、当前模型专属指导与窗口预算提示 | 进入不同子目录或切换模型时，生效的规则和提示词指导会随之变化 |
| **4. 可用工具与模型目录** | 顶层工具列表（支持增量工具更新）、工具预算说明、可用模型目录 | MCP 或工具热插拔时，模型能即时感知新增或下线的工具 |
| **5. 插件与外部应用生态** | 已启用插件说明、已连接外部 App 说明，以及扩展自定义注入的状态段 | 插件或外部连接器状态变动后立即生效 |
| **6. 多 Agent 协作状态** | 多 Agent 模式开关、可用角色与委派提示 | 决定当前会话能否派生子 Agent 以及可调用哪些角色 |

### 为什么 `WorldState` 的更新机制与压缩是绝配？

1. **平时只发增量 Diff（保 Prompt Cache）**：只要某板块没变化，后续轮次**一字不发**；只有当权限、目录、后台命令或工具发生变化时，才把变化的那一小段增量（按 `Prefix` 置顶 / `Mergeable` 合并 / `Standalone` 独立三种放置策略）追加给模型。
2. **压缩时一键“去碎片化”**：跑了四五十轮后，旧窗口里往往散落着好几条过时的“切换目录 / 改权限 / 已结束的后台进程”增量；压缩时直接把这些历史碎片全丢掉，用此刻最新的 `WorldState` **重新全量渲染一份干净基线**放进新窗口，后续轮次再以这份新基线为起点继续做增量 Diff。

### 实例演示：一次真实对话里 `WorldState` 长什么样？

下面以一次真实排障会话的 4 个节点，直接看 Codex 实际喂给模型的 `WorldState` 内容（格式取自 Codex 真实渲染快照）：

**① 第 1 轮（开新会话：全量渲染初始基线）**
在你的第一句话之前，Codex 按不同角色注入当前完整世界状态：

```xml
<!-- role: developer（权限与审批策略） -->
<permissions instructions>
Read only.
Ask for approval.
</permissions instructions>

<!-- role: user（环境上下文：目录、Shell、日期、网络策略） -->
<environment_context>
  <environments>
    <environment id="laptop" primary="true">
      <cwd>/repo</cwd>
      <shell>zsh</shell>
    </environment>
  </environments>
  <current_date>2026-06-19</current_date>
  <network enabled="true"><allowed>api.internal.example</allowed></network>
</environment_context>

<!-- role: user（当前目录生效的仓库规范） -->
# AGENTS.md instructions
<INSTRUCTIONS>
Run unit tests with pnpm test before finishing.
</INSTRUCTIONS>
```
紧接着才是你的消息：`帮我排查登录接口 500 报错`。

**② 第 2 轮（环境、权限、规范都没变）**
- Codex 拿当前 `WorldState` 和上一轮基线比对：**全部一致 → 一字不发**，只追加你的新消息，前半段上下文 100% 命中服务端 Prompt Cache。

**③ 第 3 轮（中途你放开了写入权限，并更新了 `AGENTS.md`）**
- `WorldState` **只针对发生变化的两个板块**发送最小增量 Diff（未变化的 `cwd`、`shell` 不会重发）：

```xml
<!-- role: developer（仅权限变化，增量下发） -->
<permissions instructions>
Workspace write.
Ask for approval.
</permissions instructions>

<!-- role: user（规范变化，显式声明替换旧规范） -->
# AGENTS.md instructions
<INSTRUCTIONS>
These AGENTS.md instructions replace all previously provided AGENTS.md instructions.

Run pnpm test and pnpm lint before finishing.
</INSTRUCTIONS>
```
（如果某个旧环境断开或规范被删除，则会精准发一句 `<environment id="old" status="unavailable" />` 或 `The previously provided AGENTS.md instructions no longer apply.`，防止模型产生幻觉。）

**④ 第 40 轮（触发压缩：弃旧碎片，重算干净基线）**
- 前面几十轮散落在对话里的“只读权限 → 可写权限”、“旧版规范 → 新版规范”等历史增量碎片**全部丢弃**；
- Codex 用第 40 轮此刻的最新状态，在新窗口顶部重新全量渲染出一份**唯一、无冲突、干净的 `<permissions>` + `<environment_context>` + `<INSTRUCTIONS>`**，作为新窗口的起点。
