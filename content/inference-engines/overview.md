![大模型推理物理模型：Prefill vs Decode、KV Cache 显存账本与长上下文瓶颈全景](./assets/inference-physics-overview.svg)

## Prefill 与 Decode

Prefill 处理输入前缀，Decode 基于已有状态逐个生成 token。两阶段对应不同的计算与访存模式。

| 维度 | Prefill（首字计算阶段） | Decode（逐字生成阶段） |
|---|---|---|
| **对应体感指标** | **TTFT**（Time To First Token，首字延迟） | **TPOT**（Time Per Output Token，单字生成耗时） |
| **计算形态** | 整段 Prompt（数千～数十万 Token）一次性并行矩阵乘（GEMM） | 每次仅输入最新 1 个 Token，与历史 KV 做向量-矩阵乘（GEMV） |
| **硬件瓶颈** | **Compute-Bound（算力受限）**，高算术强度，打满 Tensor Core | **Memory-Bandwidth-Bound（显存带宽受限）**，极低算术强度，卡在 HBM 搬运 |
| **Agent 典型触发** | 首轮加载系统提示词 + 工具表；每轮工具返回大段代码/日志后重算增量 | 流式输出 `<think>` 思考链、工具调用 JSON 参数与最终代码补丁 |
| **核心优化杠杆** | Prefix Caching、Chunked Prefill、FlashAttention/FlashMLA、PD 分离 | Continuous Batching、投机解码（EAGLE3/MTP）、GQA/MLA、FP8/NVFP4、CUDA Graph |

在多轮工具循环中，这两类瓶颈会反复交替冲击 Agent 的端到端耗时：

```mermaid
flowchart LR
    A[Agent 发出多轮请求<br/>系统提示词 + 历史 + 新工具输出] --> B{Prefix Cache<br/>是否命中?}
    B -->|命中 90%+| C[仅对新增工具输出做 Prefill<br/>TTFT 压缩 5~10×]
    B -->|前缀失配| D[全量 O-n² Prefill 重算<br/>GPU 算力打满 · TTFT 飙升]
    C --> E[进入 Decode 阶段<br/>每步全量读权重 + 全部 KV]
    D --> E
    E --> F[受限解码 + 投机验证<br/>吐出思考链与合法工具 JSON]
    F --> G[工具执行返回大段日志<br/>上下文膨胀进入下一轮]
```

> [!TIP] 一句话建立 Roofline 直觉
> 对单条较长请求，读入阶段通常更依赖计算能力。逐词生成阶段需要反复取用权重和历史状态，常受显存带宽限制。批量、模型结构与硬件会改变这个判断。

## KV Cache 显存估算

自回归生成之所以不必每吐一个新字就把历史全部重算一遍，靠的是把每一层已经算出的 Key 与 Value 向量缓存在显存里（即 **KV Cache**）。单 Token 的物理显存账本由一个极其朴素的公式决定：

```text
单 Token KV 显存 = 2 (K 和 V) × L (层数) × H_kv (KV 头数) × d_head (单头维度) × precision_bytes
```

随着 Agent 上下文动辄冲上 64K–200K，KV Cache 很快就会反超模型权重本身，成为显存容量与 Decode 带宽的双重杀手。模型架构演进的十年主线，几乎都在压缩这个乘积：

| 注意力架构 | 核心压缩原理 | 相对 MHA 的单 Token KV 体积 | 工程与推理引擎影响 |
|---|---|---|---|
| **MHA（多头注意力）** | 每个 Query 头独占一组 K/V 头（`H_kv = H_q`） | **100%（基准）** | 70B 级模型 128K 上下文单请求即可吃掉 >300 GB 显存，极难承载高并发长上下文 |
| **GQA（分组查询注意力）** | 多个 Query 头共享同一组 K/V 头（如 `H_q=64, H_kv=8`） | **~12.5%（8× 压缩）** | Llama / Qwen 等主流稠密与 MoE 模型标配，精度几乎无损 |
| **MLA（多头潜在注意力）** | DeepSeek 系列将 K/V 联合低秩投影压缩为单一潜在向量 `c_KV`（如 `d_c=512`）加解耦位置编码 `k_R`（`d_r=64`） | **~3%–5%（20×+ 压缩）** | 极大拉升单卡并发上下文；推理引擎需专用 `MLATokenToKVPool` / `FlashMLA` 并将权重吸收进矩阵乘 |
| **混合架构（SWA / Mamba / Linear）** | 仅部分层保留全注意力，其余层采用滑动窗口（固定上限）或常数级 SSM 状态 | **随层比例大幅封顶** | 引擎必须升级为混合内存分配器（如 vLLM HMA、SGLang `UnifiedRadixCache`、TRT-LLM `LifeCycleRegistry`） |

在此基础上，现代引擎进一步叠加 **FP8 / MXFP8 / NVFP4 KV Cache 量化**（将 `precision_bytes` 从 2 字节压到 1 字节甚至 0.5 字节），把单卡可驻留的并发 Agent 会话数再翻 2–4 倍。

## 长上下文的性能边界

标称上下文窗口定义输入容量上限。实际可用长度还受计算成本和关键信息召回率约束。

1. **计算与带宽**。在标准全注意力下，Prefill 的注意力计算量随序列长度呈二次增长。FlashAttention 能减少中间数据的读写与存储。逐词生成时，读取历史 KV 的工作量随可见上下文增加。实际延迟还受批量、并行和注意力实现影响。
2. **信息利用率**。即使请求没有超出窗口，大量过期日志和旧指令也会增加找到关键约束的难度。可以把同一条关键要求放在开头、中间和末尾，比较模型对它的遵守情况。

> [!IMPORTANT] 运行时输入压缩
> 同一段测试输出，可以在下一轮请求前[缩短旧工具结果](#/openclaw/agent-loop/budget)，也可以[把早期历史组织成摘要](#/codex/core/compaction)。运行时会结合模型窗口、预留输出和具体策略决定何时处理。
