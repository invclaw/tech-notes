```mermaid
flowchart TD
    A["跟踪剩余输入预算"] --> B["后台准备摘要"] --> C["核对前缀是否仍适用"] --> D["按需缩短工具输出和历史"]
```

## 从预留空间到逐级缩减

OpenCode 的压缩系统（`SessionCompaction`）兼顾了 [Codex 远端预压缩](#/codex/core/compaction) 的流畅度与 [OpenClaw 异构模型兜底](#/openclaw/agent-loop/budget) 的稳健性：

### 触发余量与 Prompt Cache 保护
- 默认在模型窗口上限下方保留 **15% 且至少 16K tokens** 的空闲缓冲；
- **为什么留 15% 余量？** 实测长程会话单步工具输出在 p99 会暴涨约 22K tokens——留足缓冲能吸收大输出而不触发突发溢出，让压缩前的热对话原样发出、继续吃满服务端 Prompt Cache（详见 [Anthropic / OpenAI 缓存原理](#/llm-protocols/anthropic-messages)）。

### 后台预计算（Precompute Fiber）
- 当上下文逼近压缩阈值时，系统在后台独立 Fiber 里提前对某个保留点（`keepID`）之前的历史静默做摘要（不推送流式增量、不阻塞前台交互）；
- 等到真正触线需要自动压缩时，只要 `keepID` 之后新增长的尾巴没有超过 `tailLimit`，就直接**秒级切换**这份后台摘要；若尾巴过长或后台预压失败，再回退到前台同步压缩。

### 四级渐进降采样 + 溢出阶梯缩容（防摘要请求自身溢出）
如果历史太长、连摘要请求本身都塞不进模型窗口，OpenCode 不会粗暴一刀切，而是按**四级渐进降采样**逐轮瘦身：
1. **Level 0**：保留完整原文；
2. **Level 1**：裁剪过长工具输出（首尾各留 2,000 字符）；
3. **Level 2**：直接移除工具输出，并裁剪过长工具入参；
4. **Level 3**：仅保留截断后的用户文本；
5. **Level 4**：省略该轮次。

若模型服务端依然返回“上下文太长”错误，还会自动按 **`85% → 70% → 50% → 35%`** 的固定阶梯缩容重试；同时兼容服务端原生压缩（如 [OpenAI Responses `/responses/compact`](#/llm-protocols/openai-responses) 返回的替换窗口）。

## 与其他运行时的处理方式对照

从[其他运行时怎样缩短历史](#/agent-runtime/architectures)对照摘要生成、保留边界和事件记录的差异。
