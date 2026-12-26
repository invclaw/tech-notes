## 怎样从追加式日志重建窗口

### 触发时机与非破坏结构
- **自动触发公式**：`contextTokens > contextWindow - reserveTokens`（默认预留 **16,384 tokens**），在多轮工具完成后的 `prepareNextTurn` 阶段检查（若当前工具批次刚好终结整轮且无排队消息，则跳过无意义的压缩）；同时支持 `/compact [聚焦指令]` 手动触发，以及溢出 / `length` 截断后的一次性压缩重试；
- **倒推确定保留边界（`firstKeptEntryId`）**：从最新记录往前累加 token，凑够 **`keepRecentTokens`（默认 20K）** 找到切分点，把更早历史送给模型生成结构化摘要，最后在树尾追加一条 `CompactionEntry`（旧记录永不删除）：

```mermaid
flowchart LR
    subgraph Disk["磁盘 JSONL 会话树（仅追加，旧记录永不删）"]
        Old["usr1 → ass1 → tool1<br/>（送去生成摘要 · 后续不再发给模型）"] --> Kept["usr2 → ass2 → tool2 → ass3 → tool3<br/>↑ firstKeptEntryId（原样保留近期 20K）"]
        Kept --> Cmp["追加节点：CompactionEntry<br/>（含摘要文本 + firstKeptEntryId）"]
    end
    Cmp -.->|"下一轮发给模型的实际视图"| LLM["system prompt → cmp 摘要 → usr2..tool3"]
```

### 三个工程细节
1. **超长单轮切分（Split User-Message Span）**：
   - 正常情况下切分点落在用户消息边界；但如果**单条用户指令触发了一连串长达几十轮的工具循环**，自己就超过了 20K 保留预算，切分点会落在中间某条 Assistant 消息上（**硬铁律：绝不从 `toolResult` 中间切开**，必须和对应 `toolCall` 绑定）；
   - 此时 Pi 会分别生成「更早历史摘要」和「当前超长单轮前半段摘要」，再合并成一份连贯交接总结。
2. **多次迭代压缩不丢“上一次保留的消息”**：
   - 第二次触发压缩时，摘要起点从**上一次压缩的 `firstKeptEntryId`** 开始（而不是从 `cmp` 节点之后开始），并把上一份摘要作为迭代上下文传入，确保上次幸存下来的消息这次也会被纳入总结，不出现记忆断层。
3. **摘要请求主动关闭 Prompt Cache 写入**：
   - 一次性压缩提示词几乎不会被后续请求复用，关闭缓存写可避免白白支付高昂的 Cache Write 费用（对比 [Anthropic Messages 缓存计费机制](#/llm-protocols/anthropic-messages)）。

## 同一个问题的其他实现

从[其他运行时怎样缩短历史](#/agent-runtime/architectures)对照摘要生成、保留边界和事件记录的差异。
