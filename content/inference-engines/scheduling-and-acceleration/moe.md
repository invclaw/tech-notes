```mermaid
flowchart TD
    A["读取模型权重"] --> B["按 token 选择专家"] --> C["分发到专家所在设备"] --> D["汇总计算结果"]
```

## 参数精度与跨节点通信

面对 DeepSeek-V3/V4、Qwen3-MoE 等数百 B 参数级开源 Agent 底座模型，推理引擎必须同时跨越显存容量墙与跨节点专家通信墙：

1. **前沿低精度与微缩放量化**：三家已全面支持 DeepSeek 风格 **Blockwise FP8（128×128）**、**MXFP8** 以及面向 Blackwell/Rubin 的 **NVFP4 / MXFP4** 与 **FP4 KV Cache**（包括 FP4 MLA），在几乎不掉精度的前提下将模型权重与 KV 搬运带宽压减 2–4 倍；
2. **DP-Attention + Wide-EP（宽专家并行）**：MLA 模型若在 Attention 层沿用传统 TP，每个 TP rank 都要重复存一份压缩潜向量 KV，浪费极大。现代集群改为 **Attention 层跑 DP（各 rank 独立持有自己的 KV Cache），MoE 层跑跨机 Wide-EP（Expert Parallelism）**，通过 **DeepEP**（Prefill 用高吞吐模式，Decode 用低延迟 RDMA 模式）、**NVLink One-Sided / MNNVL**（GB200 NVL72）或 Mooncake/FlashInfer 完成 All-to-All Token 分发；
3. **动态 EPLB 与双微批重叠（TBO / DBO）**：针对 MoE 路由不均导致的单卡热点，三家均实现了在线冗余专家重排（**EPLB**）；针对跨机 All-to-All 通信空泡，SGLang 的 **Two-Batch Overlap（TBO）** 与 vLLM V1 的 **Dual Batch Overlap（DBO）** 将单个批次拆成两个微批，把微批 A 的跨机通信与微批 B 的 Attention/GEMM 计算交叉重叠，把硬件利用率拉向理论极限。
