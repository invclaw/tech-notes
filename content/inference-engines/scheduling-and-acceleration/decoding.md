```mermaid
flowchart TD
    A["生成下一段输出"] --> B["想减少等待"]
    A --> C["想符合格式"]
    B --> D["提出多个候选并并行验证"]
    C --> E["按当前语法状态限制候选"]
```

## 投机解码怎样验证草稿

Decode 阶段 GPU 算力严重过剩而显存带宽吃紧。**投机解码**用一个极轻量的草稿器（Drafter）先一口气猜出后续 `k` 个 Token，再让目标大模型在**一次前向里并行验证**这 `k` 个 Token——把单次权重读取的带宽摊薄到多个 Token 上，在数学上保持**输出分布 100% 无损等价**。

对于 Coding Agent 来说，代码补丁、工具调用的 JSON 键名、文件路径与重复模板具有极高的可预测性，投机解码往往能带来 **1.8×–3× 的体感提速**。2026 年三家引擎的投机路线已全面告别早期的 Medusa/Lookahead，收敛至三大现代家族：

1. **隐藏态共享轻量头（当前主力）**：**EAGLE / EAGLE3** 与 **MTP（Multi-Token Prediction）**（如 DeepSeek-V3/V4、Qwen3、GLM、Kimi 原生内置 MTP 权重），共享目标模型 Embedding 与 LM Head，支持树状草稿验证（Tree Attention）并具备专用 CUDA Graph；
2. **零显存开销无模型草稿器**：**N-gram**（vLLM 支持 GPU 稠密扫描 `ngram_gpu`，SGLang 支持 C++ 扩展与外部语料注入 `/add_external_corpus`）与 **Suffix Automaton（SA）**（TRT-LLM `SAWorker` / vLLM `suffix`），特别适合在代码改写与长上下文引用场景中直接从历史上下文秒猜重复片段；
3. **新一代并行草稿与自适应治理**：三家均已跟进 **DFlash / DSpark**（TRT-LLM 另有 **PARD**）并行多 Token 起草；更重要的是全部引入了**在线接受率自适应步长**（vLLM `OnlineAcceptanceEstimator` / SGLang `adaptive_spec_params`）与低接受率自动熔断（TRT-LLM `SpeculationGate`），避免低可预测文本反而被投机拖慢。

## 约束解码怎样排除非法候选

Agent 调用工具时最怕两件事：一是流式输出的 JSON 参数缺括号、转义错导致反序列化失败（见 [双 API 的参数分片处理](#/llm-protocols/openai-responses/tools-and-streaming) 与 [内置工具 JSON vs `apply_patch`](#/system-prompts/builtin-tools)）；二是模型退化成“嘴上调工具”把调用语法当普通正文吐出来（见 [OpenClaw Agent Loop 纠偏](#/openclaw/agent-loop)）。

**受约束解码**把 JSON Schema / EBNF / Regex 编译成状态机，在每步采样前算出合法 Token 位掩码（Bitmask），直接把所有非法 Token 的 Logit 置为 `-∞`，从数学上保证 **100% 语法合法**。围绕真实 Agent 痛点，2026 年三家引擎完成了四项关键演进：

- **后端全面收敛至 XGrammar 与 llguidance**：替代早期较慢的纯 Python 状态机，实现亚毫秒级词表位掩码填充，并全部支持**线程池异步编译**（不阻塞 GPU 主调度循环）与**投机解码回滚**（`rollback(k)` / `execute_draft_batch`）；
- **`StructuralTag` 局部触发约束**：三家的 Tool Parser 均可按 `tool_choice` 与 `strict` 自动生成 `structural_tag`——模型输出普通自然语言时不加约束，一旦吐出工具调用起始标签立即锁死为严格 JSON Schema；
- **Reasoning 推理阶段门控（防锁死思考链）**：全段强制 JSON 会直接摧毁推理模型的思考质量。SGLang 通过 `ReasonerGrammarBackend`、vLLM 通过 `StructuredOutputManager` + `ConstraintBounds` 自动跳过 `<think>...</think>` 思考区间，仅在闭合后激活语法约束；TRT-LLM 更内置 **`ThinkingBudgetLogitsProcessor`** 在思考超预算时自动注入闭合标签（并对 Overlap 单步滞后做了状态机防重入）；
- **CUDA Graph 可捕获语法解码**：TRT-LLM 推出 **`CapturableGuidedDecoder`**，利用自定义 `hostfunc` 将语法状态推进与掩码应用直接嵌入 CUDA Graph，彻底消除传统方案“一开结构化输出就退回 Eager 模式、吞吐腰斩”的顽疾。

> [!WARNING] 2026 源码实证勘误：关于 SGLang 的 FSM Jump-Forward
> 许多早期资料仍将“压缩 FSM Jump-Forward（确定性样板多 Token 零前向跳跃）”作为 SGLang 区别于 vLLM 的核心特性。经 `dacaf1d7` 主线源码核实，**SGLang 通用语法后端（`XGrammar` / `LLGuidance` / `Outlines`）与 `Scheduler` 主循环已移除 FSM jump-forward 逻辑**。当前三家引擎在结构化输出提速上的共识已统一转向：**XGrammar/LLGuidance 亚毫秒位掩码 + 后台异步编译 + CPU/GPU 重叠填码 + 配合 EAGLE/MTP/N-gram 投机解码加速样板 Token**。
