## 为什么分词和模型执行分属不同进程

在 Python 主导的推理引擎里，HTTP JSON 序列化、Chat Template 渲染、Tokenizer 编解码与 SSE 流式字符串拼接都会频繁争抢 **Python GIL**。一旦高并发 Agent 同时拉起上百条长流式 SSE 连接，单进程架构下 GPU 调度循环会被前端抖动拖得支离破碎。

因此 2026 年三家引擎**无一例外完成了“前端 API 进程 ↔ ZMQ IPC ↔ 独立调度/GPU 执行进程”的彻底隔离**：

```mermaid
sequenceDiagram
    participant Client as Agent Harness<br/>(OpenClaw / Codex / OpenCode)
    participant API as HTTP 前端进程<br/>(FastAPI / Multi-Frontend)
    participant IPC as ZMQ 零拷贝 IPC<br/>(msgspec / HMAC / SHM)
    participant Sched as 调度器进程<br/>(Prefix Cache + Overlap Loop)
    participant GPU as GPU Worker / Runner<br/>(CUDA Graph + Attn + Guided)
    participant Detok as 增量解码与解析<br/>(Reasoning + Tool Parser)

    Client->>API: POST /v1/chat/completions 或 /v1/responses 或 /v1/messages
    API->>API: Chat Template 渲染 + Tokenize + 准入流控
    API->>IPC: 异步投递 Tokenized Request（大张量走 SHM/TensorIPC）
    IPC->>Sched: 命中 Prefix Cache → 仅排入增量 Prefill Chunk
    loop 每步 1-Step Overlap 迭代
        Sched->>GPU: 下发增量批元数据（CUDA Graph / Piecewise 图执行）
        GPU->>GPU: Attention + FusedMoE + Grammar Bitmask + 采样/投机验证
        GPU-->>Sched: 设备端回填 Future Token + 异步拷贝上一步 Token ID
        Sched-->>Detok: 推送 BatchTokenIDOutput
        Detok-->>API: 增量拆出 reasoning_content / tool_calls / content
        API-->>Client: SSE data: {...}\n\n（断连即时发 AbortReq）
    end
```

## 同一条请求在三种引擎中经过哪些模块

对照三份 2026-11-24 主线源码实证基线（vLLM V1 `@ 9cd5cde`、SGLang `@ dacaf1d7`、TensorRT-LLM `1.4.0rc5 @ e627ac85`），七个核心环节的真实模块映射如下：

| 生命周期阶段 | vLLM V1 (`9cd5cde`) | SGLang (`dacaf1d7`) | TensorRT-LLM `1.4.0rc5` (`e627ac85`) |
|---|---|---|---|
| **① HTTP 协议面与多协议支持** | FastAPI `OpenAIServingChat` / `responses/api_router.py`；支持多 API Server 共享 `SharedAdmissionStats` 准入限流（超限返 503） | FastAPI + `ORJSONRoute`（支持 Uvicorn 多 worker / Granian / 可选 Rust 监听）；覆盖 Chat、Responses、**原生 Anthropic `/v1/messages`**、Ollama、Realtime | FastAPI + uvloop `OpenAIServer` + **`MultiFrontendServing`**（多前端共享底层 Executor）；覆盖 Chat、Responses、**原生 Anthropic `/v1/messages`** 与 Harmony |
| **② Tokenizer 与 IPC 边界** | P0 `AsyncLLM` + `InputProcessor` ↔ ZMQ `ROUTER/DEALER` + `msgspec` 零拷贝 + `TensorIPC` ↔ P1 `EngineCoreProc` | `TokenizerManager` ↔ ZMQ `PUSH/PULL`（多模态走 SHM；DP 经 `DataParallelController`）↔ `Scheduler` Rank 0 再广播 TP/CP | `LLM.generate_async` → `GenerationExecutorProxy` ↔ **HMAC 签名 ZMQ `IpcQueue`**（支持 MPI / RPC / Ray 编排与批合发）↔ `GenerationExecutorWorker` |
| **③ 调度器与批组织** | `Scheduler` / `AsyncScheduler`：对称 `token_budget` + 默认 Chunked Prefill + 纯重算抢占 | `Scheduler.event_loop_overlap`：Prefill 优先 + `LPM`（`bounded_lpm`）+ `FutureMap` 双流异步重叠 | `PyExecutor._executor_loop_overlap` + C++ `Capacity/MicroBatchScheduler` 或 `KVCacheV2Scheduler` + `beneficialToSkip()` + `AgentTree` |
| **④ ModelRunner 与图加速** | 模块化 V2 `GPUModelRunner`（UVA 持久化 `RequestState` / `BlockTables`）+ `VLLM_COMPILE` 分片 + **`FULL_AND_PIECEWISE`** CUDA Graph | `TpModelWorker` → `ModelRunner`：`decode_cuda_graph_runner`（Full/Breakable/Piecewise）+ `prefill_cuda_graph_runner` + TBO 双微批 | `ModelEngine`（**纯 PyTorch 后端，旧 `.engine` 后端已移除**）+ `torch.compile` + Decode/Breakable Prefill 图 + 旗舰模型芯片定制 **`modeling_v2`** |
| **⑤ Attention 与 KV 引擎** | `BlockPool`（O(1) 链式哈希 + HMA）+ `KVConnectorBase_V1`；FA2/3/4、FlashInfer、FlashMLA、Mamba | `UnifiedRadixCache` + `HiCache`（L1/L2/13 种 L3）；FlashInfer、FA3/4、FlashMLA、TRTLLM、DSA、KDA | C++ `KVCacheManager` V1/V2（32B SHA-256 `BlockRadixTree` + 四级 `StorageManager`）；`trtllm-gen`、FMHA、FlashMLA、FP4-MLA、CuTe-DSL MegaMoE |
| **⑥ 受约束解码与解析器** | `StructuredOutputManager`（与 GPU forward 并行填码 + `ConstraintBounds` 跳过思考）+ 新一代增量 **`ParserEngine`**（40+ 模型解析器） | `GrammarManager`（异步编译）+ `ReasonerGrammarBackend` + `FunctionCallParser`（40+ 检测器自动生成 `structural_tag`） | **`CapturableGuidedDecoder`**（`hostfunc` 嵌入 CUDA Graph + 投机回滚）+ `ThinkingBudgetLogitsProcessor` + 16+ Tool/Reasoning 解析器 |
| **⑦ Detokenize 与 SSE 推送** | P0 `OutputProcessor` 分片解码（命中 stop 立即 `abort_requests_async`）→ `ChatStreamProcessor` 推送 `text/event-stream` | 独立 **`DetokenizerManager`** 进程分组解码 + `msgspec.json.Encoder` 零拷贝拼 SSE；首块预跑校验，失败返 HTTP 400 而非假 200 | 可选独立 **`PostprocWorker` 多进程池**卸载解码/Tool/JSON 拼装 → FastAPI `StreamingResponse` + 断连异步监听即时取消后端请求 |

## 比对实现时采用的代码版本

越过 HTTP 推理协议边界（参见 [大模型推理协议演进全景](#/llm-protocols/overview)）往下看，当前生产级自托管推理世界由 **vLLM V1**、**SGLang** 与 **TensorRT-LLM** 三强主导。本专题全部机制均基于 2026-11-24 一线源码实证核验，**三家在 2026 年都经历了决定性的范式演进**：

| 引擎 | 源码核验基线（2026-11-24） | 2026 核心架构演进（实证纠偏） | 核心设计定位 |
|---|---|---|---|
| **vLLM V1** | `vllm-project/vllm` `@ 9cd5cde` | **V0 已彻底退出**，`AsyncLLM` + `EngineCoreProc` + 模块化 V2 `GPUModelRunner` 成为唯一生产架构 | **极简对称核心 + 硬件中立插件生态**：首发模型覆盖最广、组件正交解耦 |
| **SGLang** | `sgl-project/sglang` `@ dacaf1d7` | 默认收口至 **`UnifiedRadixCache`**（含 Rust 树核）；**主线已移除通用 FSM jump-forward**，全面转向 XGrammar/LLGuidance + Overlap + 投机解码协同 | **树状前缀原语 + 一体化高性能栈**：多轮/多分支前缀共享、HiCache 与 Rust `sgl-router` 深度闭环 |
| **TensorRT-LLM 1.4** | `NVIDIA/TensorRT-LLM` `1.4.0rc5 @ e627ac85` | **传统离线 `.engine` TRT 后端已彻底移除**，统一为 **`backend="pytorch"`** + C++ nanobind 核心状态机（`KVCacheManagerV2`）+ 原生 Anthropic `/v1/messages` | **PyTorch 敏捷前端 + NVIDIA 芯片级极限内核**：Blackwell/Rubin NVFP4、`trtllm-gen`、多租户 SHA-256 隔离 |
