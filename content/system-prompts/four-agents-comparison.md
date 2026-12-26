![四大主流 Agent 系统提示词架构对比](./assets/system-prompt-arch.svg)

## 四种系统提示词的结构

[OpenClaw](#/openclaw/overview)、[Codex](#/codex/overview)、[OpenCode](#/opencode/overview) 与 [Pi](#/pi/overview) 在常驻指令、模型路由和工具描述的划分上存在差异。

| 对比维度 | [OpenClaw](#/openclaw/overview)（精密分层派） | [Codex](#/codex/overview)（联合训练+增量派） | [OpenCode](#/opencode/overview)（因模施教派） | [Pi](#/pi/overview)（极简留白派） |
|---|---|---|---|---|
| **体量与风格** | 模块化中等体量（十余个固定语义段，按需开关） | 基础指令精炼 + 动态内容全拆进 `WorldState` | **按模型家族剧烈分化**：Claude 仅 **300B**，GPT **2.8KB**，Kimi/Meta 高达 **8–9KB** | **极简主义**：仅几条核心规则 + 每个启用工具 1 行简介 |
| **按模型家族定制** | Provider 插件可定向覆盖 `interaction_style` / `tool_call_style` / `execution_bias`（内置 GPT-5 行为契约） | 底层模型本身与 Codex 联合训练，高度内化 `apply_patch` 与 Responses 协议 | **最激进**：源码直接维护 `anthropic.txt` / `gpt.txt` / `kimi.txt` / `meta.txt` / `trinity.txt` 多套模板 | 几乎不做模型特化，依赖模型原生能力与用户扩展 |
| **Prompt Cache 保护** | 在系统提示词内部硬划**缓存边界**：大块静态前缀在上，动态工具/渠道在下，日期/进程移入独立 `Runtime Context` 载体 | 基础提示词作为 `Prefix` 置顶；动态变化通过 [`WorldState`](#/codex/core/world-state) 平时只追加 Diff | 静态系统模板 + 按启用工具动态拼接一次，尽量保持会话内不变 | 具名 XML Section 结构 + 完整 Skill 正文按需延迟加载 |
| **行动偏置（防偷懒/防瞎拒）** | **最明确**：单设 `Execution Bias` 与 `Promised Work`，明确告知“风险由运行时沙箱兜底，有工具就干到底、别瞎提前拒绝、别把 running 当完成” | 靠 [`<permissions instructions>`](#/codex/security-and-approval) 做规划对齐 + 独立 `update_plan` 与 `guardian` 审查提示 | 重点区分“中间解说（Commentary） vs 最终答复（Final Answer）”，要求并行调工具、遇 Steer 默认顺势融入 | 几乎不说教，只要求简洁与标清路径 |

## OpenCode 模板选择机制

OpenCode 将模型专用指令保存在 `packages/core/src/plugin/system-prompt/`。不同模板的长度和约束范围存在明显差异。
- **`anthropic.txt`（给 Claude）只有 300 字节**——几乎只叮嘱了一句“代码注释密度跟周围保持一致，别乱加注释”；
- **`gpt.txt`（给 GPT）有 2.8 KB**——重点教它“工作时在 Commentary 通道简短同步发现，别把追问放进解说里，独立工具尽量并行调，遇到用户中途 Steer 别推倒重来”；
- **`kimi.txt` / `meta.txt` / `trinity.txt` 涨到了 7.8–8.8 KB**——需要显式把更细的工具纪律、防偷懒约束和代码风格规矩写透。

模板长度与行为表现之间缺乏直接对应关系。评估时需要控制模型版本、工具定义、任务类型与宿主策略。模型的[后训练](#/agent-post-training/overview)和[接口约束](#/llm-protocols/anthropic-messages)也会影响指令执行效果。

## 运行时对提示词行为的影响

1. **工具契约**。补丁和精确替换依赖不同的参数结构、上下文匹配规则及错误返回格式，详见[工具定义](#/system-prompts/builtin-tools)。
2. **上下文管理**。动态字段影响[前缀缓存](#/inference-engines/kv-cache-and-prefix)，历史保留和压缩策略影响模型能使用的信息。
3. **执行授权**。[沙箱](#/agent-sandbox/overview)、工具策略和审批配置决定可执行操作的实际范围。
