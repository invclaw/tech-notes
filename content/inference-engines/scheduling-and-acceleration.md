请求 A 已经在回复短问题，请求 B 刚刚送来一份长日志。如果为了处理 B 的全部输入而长时间暂停 A，用户会看到回答卡在半句。下面从这个调度问题出发。

![连续批处理、CPU/GPU 异步重叠、PD 分离与三大推理加速支柱全景图](./assets/scheduling-pd-acceleration.svg)

## 请求怎样加入和退出当前批次

早期静态批处理必须等同一批里最长的请求生成完才能释放槽位，GPU 大量空转；迭代级**连续批处理（Continuous Batching / In-Flight Batching）**改为每生成 1 个 Token 就重新组批，随时有请求结束就立刻补入新请求。

但 Agent 场景立刻引出新矛盾：**某会话刚读完 30K 行代码发来超长 Prefill，若一次性整段算完需要 2 秒，同机正在流式吐字的 30 个其他会话就会集体卡死 2 秒（Head-of-Line Blocking）**。解法就是 **Chunked Prefill**——把超长 Prompt 按固定切片（如 2K–8K tokens）拆成多步，每步与在途 Decode 混合执行。

三家引擎在 2026 年的调度器演进呈现出清晰分叉：

| 引擎 | 调度核心模型 | 排队排序与防饿死 / 防雪崩机制 | 显存不足抢占策略 |
|---|---|---|---|
| **vLLM V1** | **完全对称的 `token_budget` 模型**（`Scheduler.schedule`）：彻底取消 V0 分离的 Prefill/Decode 阶段，默认开启 Chunked Prefill，统一按 `num_computed_tokens` 追赶目标长度 | 先保 `running` 再纳 `waiting`；`long_prefill_token_threshold` 防止单个长 Prompt 独占预算；`cache_aware_window` 重排等待队列提升前缀局部性 | **纯重算抢占**：释放尾部/低优先请求的 KV 块并重置进度放回队头（彻底移除 V0 复杂低效的 CPU Swap 路径） |
| **SGLang** | **Prefill 优先连续批处理**（`get_next_batch_to_run`）：有可接纳新请求时优先做 Prefill（辅以 `prefill_decode_interval` 保护大 Decode 批的 TPOT），支持自适应 `chunked_prefill_size` 与 `--enable-mixed-chunk` | 默认 **`LPM`（最长前缀匹配）**+ `bounded_lpm` 防饥饿；另有 `dfs-weight`、`hrrn`、`uniboost` 等树感知与尾延迟策略 | 显存耗尽时执行 **Retraction** 回退部分 running 请求（可释放或经 `UnifiedRadixCache.backup_kv_cache` 暂存 Host 内存） |
| **TensorRT-LLM 1.4** | V1 为 C++ `CapacityScheduler`（`MAX_UTILIZATION` / `GUARANTEED_NO_EVICT`）+ `MicroBatchScheduler`；V2 为统一 **`KVCacheV2Scheduler`**（`BudgetTracker` + `PrefixWaitPlanner`） | **`beneficialToSkip()`**：检测到前序在途 Prefill 即将产出相同前缀块时，主动暂缓后续同前缀请求，**杜绝并发冷启动雪崩重算**；内置 **`AgentTree`** 按比例混合调度 Agent 与 Chatbot 流量；`reuse_adjusted_compute()` 仅对未命中前缀扣减预算 | V1 支持 `GUARANTEED_NO_EVICT` 预留全周期显存或 `MAX_UTILIZATION` 暂停低优请求；V2 支持可配置生成抢占 `gen_preemption` |

## CPU 如何准备下一批计算

当单步 Decode 在现代 GPU 上被压缩到 5–15 毫秒时，如果每步都要“GPU 算完 → 同步拷回 CPU → CPU 跑 Python 调度和前缀匹配 → 再发射下一步”，CPU 侧 2–3 毫秒的“调度税”会直接吃掉 20%+ 吞吐。

三家引擎在 2026 年**不约而同把 1-Step CPU/GPU 异步重叠作为主力默认路径**：

```mermaid
sequenceDiagram
    participant CPU as CPU 调度与后处理线程
    participant GPU as GPU Forward / Copy 双流

    Note over CPU,GPU: 核心思想：调度 Batch t 时，GPU 正在算 Batch t-1
    par 重叠窗口 1
        CPU->>CPU: 1. 调度 Batch t（前缀匹配/分配槽位/写入占位 Token）
        GPU->>GPU: 执行 Batch t-1 前向与采样
    end
    CPU->>GPU: 2. 异步发射 Batch t 前向 Kernel（设备端回填 t-1 输出）
    par 重叠窗口 2
        GPU->>GPU: 执行 Batch t 前向计算
        CPU->>CPU: 3. 同步处理 Batch t-1 收尾（停用词/更新缓存/推进语法/发 Detokenizer）
    end
    CPU->>GPU: 4. 发射 Batch t 的 Grammar Bitmask 与采样（依赖 t-1 刚产出的 Token）
```

- **SGLang `event_loop_overlap`**：双流（`forward_stream` + `copy_stream`）配合 **`FutureMap`**——调度 Batch `t` 时用负索引占位未知的上一步输出，在 GPU 侧直接把 Batch `t-1` 的设备输出张量回填为 Batch `t` 的 `input_ids`，无需 CPU 等待同步；
- **vLLM V1 `AsyncScheduler` & `EngineCore.step()`**：Worker 侧在 UVA 内存持久化维护 `RequestState` / `InputBuffers` / `BlockTables`，每步只传增量 `SchedulerOutput`；`AsyncScheduler` 用 `num_output_placeholders` 提前规划下一批，且在 GPU 执行 `execute_model(non_block=True)` 期间并发在 CPU 侧计算 `get_grammar_bitmask()`；
- **TensorRT-LLM `_executor_loop_overlap()`**：在 `pp_size == 1` 时默认开启，发射本轮前向（消费 `previous_tensors_device`）的同时在 CPU 并行执行上一轮 KV 延迟释放、响应推送与分离部署异步推 KV（`_send_kv_async`）。

## 何时分开部署 Prefill 与 Decode

即使开了 Chunked Prefill，只要 Prefill 和 Decode 共处同一张卡，高算力需求的 Prefill 切片仍不可避免地拉高 Decode 的 TPOT 尾延迟，且两者最优的并行切分策略（TP/DP/EP）截然不同。**PD 分离**将集群物理拆分为专用 Prefill 池（优化算力与 TTFT）与专用 Decode 池（优化大 Batch 显存带宽与 TPOT），算完 Prefill 后经高速网络把 KV Cache 直传给 Decode 节点：

| 维度 | vLLM V1 | SGLang | TensorRT-LLM 1.4 |
|---|---|---|---|
| **核心组件** | `KVConnectorBase_V1` + `WAITING_FOR_REMOTE_KVS` 状态机 + 在途流控 `max_num_inflight_kv_loads` | `PrefillBootstrapQueue` / `DecodePreallocQueue` / `DecodeTransferQueue` + `CommonKVBootstrapServer` | `OpenAIDisaggServer` + `DisaggCoordinatorService` + C++ `CacheTransceiver` / Python 原生传输栈 |
| **KV 传输后端** | **NIXL**（Pull/Push）、**Mooncake**、MoRIIO | **Mooncake**、**NIXL**（含 `PackedKVSender`）、MoRI、Ascend | **NIXL**（默认推荐，含信用调度与在途取消）、**UCX**、**MPI**、**Mooncake**、Blob 对象存储 |
| **关键工程特性** | 接收失败（`failed_recving`）自动安全回退本地重算；支持与本地 L2 Offload 通过 `MultiConnector` 组合 | **Decode 端先查本地 RadixCache**（`_match_prefix_and_lock`），已命中前缀免传 RDMA；支持动态角色切换 `/pd_role_switch` 与 **E-P-D** 多模态编码三分离 | `CacheFormatter` / `MLACacheFormatter` / `RnnCacheFormatter` 原生支持 **P/D 异构并行切分**（不同 TP/PP/CP）与混合 SSM 状态转换；支持动态扩缩容与 E-P-D |

> [!TIP] 什么时候该上 PD 分离？
> 如果业务以超长上下文 Agent（代码库分析、长文档检索）+ 严格 TPOT SLA 为主，PD 分离收益巨大；但在短上下文、中小规模并发下，KV 传输延迟、Bootstrap 协调和双池弹性配比的运维复杂度未必优于单池 **Mixed Chunk + Overlap Scheduler**。
