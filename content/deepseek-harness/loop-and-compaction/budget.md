```mermaid
flowchart TD
    A["读取当前会话分支"] --> B["修剪旧工具结果与大媒体"] --> C["按需生成摘要"] --> D["组合近期事件作为下一轮输入"]
```

## 各插件处理哪一种输入

与其他框架把压缩逻辑写死在核心不同，DSH 将压缩建模为可选能力接缝（**不属于 Agent Loop 主干**），拆成 **4 个独立可插拔 Cordis 插件**，并引入了极其严谨的**日志锁 + 位置遮蔽**机制：

1. **日志级事务锁（防半成品压缩污染）**：
   - 压缩全流程由三类仅写入日志的事件括住：**先追加 `compaction/start`（加锁） → 写入 `compaction/summary` 与带 `surfaceOp: { op: 'replace', startSeq, endSeq }` 的替换检查点 → 最后才追加 `compaction/end`（解锁）**；
   - 如果压缩中途进程崩溃，日志里会留下未配对的 `compaction/start`，系统一眼识别为遗留锁而非“假装压缩成功”。
2. **先修剪再摘要，能省一次 LLM 就省一次**：
   - `compaction-basic` 在 `agent/pre-step` 响应 token 压力、在 `agent/request-error` 响应规范溢出；
   - 一旦触发，**先调用可选的 `compaction-tool-result-pruner` 修剪超大工具输出**（每条修剪记录 `originalSeq` / `replacementSeq` 与削减字符数），再用单例 `ctx.tokenMeter` 重新测量——**如果修剪完已经够用，直接推进替换代次，完全省掉一次摘要模型调用！**
3. **位置跨度遮蔽与超大单轮切分**：
   - 因为日志仅追加、旧事件永不删，摘要检查点通过 `shadowedSeqs` 精确遮蔽被替代的旧节点；
   - 边界只需保证**工具调用/结果配对平衡**（`toolPairingBalancedBefore/After`），不必卡死整个 Turn，因此一个超大轮次里已经闭合的早期步骤也可以提前压缩；
   - 默认用产生最新助手消息的路由来生成摘要，避免“首次请求就溢出的新路由”替自己做摘要失败。
4. **图片超限卸载（`compaction-image-offload`）与手动 `/compact`**：
   - 当支持图片的路由因图片超预算拒收时，按精确的 `(seq, imageIndexes)` 持久化卸载为占位文本；手动 `/compact`（`command-compact`）则作为轮次间维护与排队提示词严格串行。
