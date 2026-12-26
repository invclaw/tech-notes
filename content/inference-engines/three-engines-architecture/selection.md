![单条 Agent 工具调用请求在 vLLM V1、SGLang 与 TensorRT-LLM 1.4 中的七段端到端流水线对照](./assets/three-engines-request-pipeline.svg)

## 各引擎把优化重点放在哪里

跳出具体类名，三家引擎实际上代表了三种截然不同的系统工程哲学：

1. **vLLM V1 — “极简内核 + 正交插件 + 硬件中立”**：
   - 把调度简化为单一 `token_budget`，把前缀缓存简化为 O(1) 块哈希，把抢占简化为纯重算，把多级卸载与 PD 分离全部收口到统一的 `KVConnectorBase_V1` 接口；
   - **最大红利**：新模型（DeepSeek-V4 / Qwen4 / Gemma4 / 混合 Mamba）与异构硬件（NVIDIA / AMD ROCm / XPU）适配速度全行业最快，团队上手与二次开发心智负担最低；
   - **主要权衡**：海量后端与连接器组合导致测试与调优配置面庞大，且跨节点缓存亲和需配合外部路由网关完成闭环。

2. **SGLang — “前缀树原语优先 + 全栈垂直一体化”**：
   - 从诞生起就围绕显式基数树（如今演进为 `UnifiedRadixCache`）构建整条技术栈：树感知 `LPM` 调度、按 TTFT 预算裁尾的 `TLRUStrategy`、原生 `HiCache` 逐层异步预取，以及仓内自带的 Rust `sgl-router` + `sgl-kv-indexer`；
   - **最大红利**：面对超高前缀复用、多分支探索和超大 MoE 集群（DeepSeek 系列 DP-Attention + DeepEP + TBO），从网关到 GPU 算子的整套闭环开箱即用、吞吐极高；
   - **主要权衡**：对路由层亲和强依赖（`sgl-kv-indexer` 当前为单点内存软状态）；通用主线已移除 FSM jump-forward，样板加速需搭配投机解码使用。

3. **TensorRT-LLM 1.4 — “PyTorch 敏捷外壳 + C++ 状态机内核 + NVIDIA 芯片极限”**：
   - 彻底告别过去“离线编引擎动辄半小时、改一行模型代码就重编”的沉重包袱，转向 `backend="pytorch"` 直接加载 HF 权重，同时把 KV 管理、调度、传输与专家均衡牢牢留在 C++（经 nanobind 零拷贝暴露），并在 Blackwell（SM100/103）/ Rubin（SM107）上压榨出 `trtllm-gen`、CuTe-DSL MegaMoE、NVFP4 与 `modeling_v2` 的芯片级极限；
   - **最大红利**：在最新代 NVIDIA 旗舰集群上往往具备最高性能上限；且在企业级多租户安全（SHA-256 防碰撞）、CUDA Graph 内受约束解码（`CapturableGuidedDecoder`）、子 Agent 亲和路由与原生 Anthropic `/v1/messages` 协议上极为完备；
   - **主要权衡**：深度绑定 NVIDIA 硬件生态；当前 `1.4.0rc5` 正处于 V1→V2 管理器与 `models/`→`modeling_v2/` 并行迁移期，配置项超过万行，调优与排障门槛最高。

## 按任务特点缩小测试范围

没有绝对的“最强引擎”，选型应直接锚定你的 **Agent 流量形态、协议栈与硬件底座**：

| Agent 典型生产场景 | 首选引擎 | 次选 / 备选 | 核心决策依据 |
|---|---|---|---|
| **多轮长对话 + 多分支子 Agent 探索（高前缀共享）** | **SGLang** | TensorRT-LLM 1.4 | `UnifiedRadixCache` + `LPM` + `HiCache` 逐层回载 + Rust `sgl-router` 形成开箱闭环；TRT-LLM 的 `ConversationRouter`（含 `subagent_affinity_id`）与 `beneficialToSkip()` 同样极具竞争力 |
| **高频工具调用 + 强推理模型 + 严格 JSON Schema** | **三家均强（按硬件细选）** | 追求极限稳态选 TRT-LLM / 追求 40+ 开源模型即插即用选 vLLM V1 & SGLang | TRT-LLM `CapturableGuidedDecoder` 把语法约束嵌进 CUDA Graph 且内置 `ThinkingBudget`；vLLM V1 与 SGLang 覆盖 40+ 开源模型解析器并自带 Reasoning 门控与 `StructuralTag` |
| **Blackwell / GB200 NVL72 / Rubin 超大 MoE 集群** | **TensorRT-LLM 1.4** | SGLang | `trtllm-gen`、CuTe-DSL MegaMoE、NVFP4/FP4-MLA、MNNVL Wide-EP 与 `modeling_v2` 在 NVIDIA 最新代卡首发深度领先；SGLang 的 DP-Attention + DeepEP + TBO 也是主力选择 |
| **多云异构硬件（含 AMD ROCm）或紧追社区首发新模型** | **vLLM V1** | SGLang | vLLM V1 的硬件中立抽象、HMA 混合注意力与活跃社区使其对新架构与非 NVIDIA 算力的支持覆盖最广 |
| **强合规多租户企业 Agent 平台（防跨租户 KV 串数据）** | **TensorRT-LLM 1.4（V2）** | vLLM V1 / SGLang（需严配 `salt`） | TRT-LLM `KVCacheManagerV2` 原生强制 32 字节 SHA-256 链式哈希 + `ReuseScope(loraId, salt)` + 业务保留优先级 + `AgentTree` 流量配额治理 |
| **需要原生对接 Claude Code / Anthropic `/v1/messages` 协议** | **SGLang / TensorRT-LLM 1.4** | vLLM V1（经协议网关转换） | SGLang 与 TRT-LLM 1.4 均原生内建 `/v1/messages` 端点与流式块转换（协议差异参见 [Anthropic Messages 协议](#/llm-protocols/anthropic-messages)） |

> [!TIP] 给自建 Agent 推理底座的落地建议
> 比较时同时记录首字延迟、逐词延迟、吞吐和显存占用。再分别调整[提示词前缀](#/system-prompts/engineering-principles)与[压缩时机](#/openclaw/agent-loop/compaction)，避免把输入差异误判为引擎的性能差异。
